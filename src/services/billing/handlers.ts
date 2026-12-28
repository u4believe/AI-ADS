/** What billing does with other services' events. Each is handled once (the inbox), in one transaction. */
import type { Db } from '../../core/db.ts';
import type { Handlers } from '../../platform/bus.ts';
import { once } from '../../platform/inbox.ts';
import type { Envelope } from '../../platform/events.ts';
import { post } from './ledger.ts';

export function billingHandlers(db: Db): Handlers {
  return {
    // AI and media costs, and escrow money, posted exactly once per reference (the ledger also refuses a repeat).
    'ledger.post': (e) => once(db, e, async (q) => {
      const d = (e as Envelope<'ledger.post'>).data;
      await post(q, { kind: d.kind, clientId: d.client_id, reference: d.reference, memo: d.memo, entries: d.entries });
    }).then(() => {}),
    // "Delete my data": the plan and renewal records go; payments and the ledger stay, as the books require.
    'business.deleted': (e) => once(db, e, async (q) => {
      const { client_id } = (e as Envelope<'business.deleted'>).data;
      const sub = await q.one<{ c: string | null }>('SELECT paystack_customer_code AS c FROM subscriptions WHERE client_id = ?', [client_id]);
      if (sub?.c) await q.run('DELETE FROM paystack_subscriptions WHERE customer_code = ?', [sub.c]);
      await q.run('DELETE FROM subscriptions WHERE client_id = ?', [client_id]);
    }).then(() => {}),
  };
}
