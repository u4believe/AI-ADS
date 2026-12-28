/**
 * What core does with other services' events. Plan reminders: billing decides which plans end soon or have ended
 * (src/services/billing/reminders.ts) and core, which knows the owners, emails them. Each email goes once per plan
 * period: the event carries that period's key, and the email log refuses a second send with the same key.
 */
import type { Db } from './db.ts';
import type { Handlers } from '../platform/bus.ts';
import type { Envelope } from '../platform/events.ts';
import { EmailError, planEndedEmail, planEndingEmail, sendEmail, type EmailProvider } from './email.ts';

const payUrl = () => `${(process.env.AIADS_PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/plan`;

async function ownerEmail(db: Db, clientId: string): Promise<string | null> {
  const r = await db.one<{ email: string | null }>('SELECT u.email FROM businesses b JOIN users u ON u.id = b.user_id WHERE b.id = ?', [clientId]);
  return r?.email ?? null;
}

export function coreHandlers(db: Db, o: { provider?: EmailProvider; now?: () => Date } = {}): Handlers {
  const remind = (ended: boolean) => async (e: Envelope) => {
    const d = (e as Envelope<'plan.ending_soon'>).data;
    const to = await ownerEmail(db, d.client_id);
    if (!to) return;   // the business was deleted, or has no email
    const end = new Date(d.period_end);
    const daysLeft = Math.max(1, Math.ceil((end.getTime() - (o.now?.() ?? new Date()).getTime()) / 86_400_000));
    const message = ended
      ? planEndedEmail(to, { planName: d.plan_name, periodEnd: d.period_end, payUrl: payUrl() })
      : planEndingEmail(to, { planName: d.plan_name, periodEnd: d.period_end, daysLeft, payUrl: payUrl() });
    try {
      await sendEmail(db, message, { kind: ended ? 'plan_ended' : 'plan_ending', clientId: d.client_id, dedupeKey: d.dedupe_key, provider: o.provider });
    } catch (err) {
      // Email not set up on this server: nothing will go through, so do not retry this one forever.
      if (err instanceof EmailError && /not set up/.test(err.message)) { console.error(`Plan reminder not sent: ${err.message}`); return; }
      throw err;   // retried by the bus
    }
  };
  return {
    'plan.ending_soon': remind(false), 'plan.ended': remind(true),
    // A chosen Meta account answers the ad-account page's questions from Meta itself, not the owner's word.
    'connection.account_chosen': async (e) => {
      const d = (e as Envelope<'connection.account_chosen'>).data;
      if (d.platform !== 'meta') return;
      const a = d.account;
      const currency = a.currency === 'NGN' || a.currency === 'USD' ? a.currency : null;
      if (!(await db.one('SELECT 1 FROM businesses WHERE id = ?', [d.client_id]))) return;
      await db.run(
        `INSERT INTO ad_account_setup (client_id, setup_path, ad_account_id, currency, payment_method_ticked, connect_status)
         VALUES (?, 'existing_account', ?, ?, ?, 'connected')
         ON CONFLICT (client_id) DO UPDATE SET setup_path = COALESCE(ad_account_setup.setup_path, 'existing_account'), ad_account_id = excluded.ad_account_id,
           currency = COALESCE(excluded.currency, ad_account_setup.currency), payment_method_ticked = excluded.payment_method_ticked, connect_status = 'connected', updated_at = now()`,
        [d.client_id, a.id.startsWith('act_') ? a.id : `act_${a.id}`, currency, Boolean(a.has_payment)]);
    },
    'connection.removed': async (e) => {
      const d = (e as Envelope<'connection.removed'>).data;
      if (d.platform === 'meta') await db.run("UPDATE ad_account_setup SET connect_status = 'not_connected', updated_at = now() WHERE client_id = ?", [d.client_id]);
    },
  };
}
