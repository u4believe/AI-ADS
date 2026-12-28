/**
 * When an SLO is missed, the admins are emailed (ALERT_EMAIL, or every admin user), at most once an hour per SLI.
 * SLIs with too few events to judge are never alerted on.
 */
import type { Db } from './db.ts';
import { sendEmail } from './email.ts';
import { allSlis } from './sli.ts';
import type { Sli } from '../platform/slo.ts';

const show = (s: Sli) => (s.value === null ? 'no data' : `${s.value}${s.unit === '%' ? '%' : s.unit === 's' ? ' s' : ''}`);

export async function checkSlos(db: Db, o: { now?: Date } = {}): Promise<Sli[]> {
  const missed = (await allSlis(db)).filter((s) => s.ok === false);
  if (!missed.length) return [];
  const to = process.env.ALERT_EMAIL?.trim()
    ? [process.env.ALERT_EMAIL.trim()]
    : (await db.all<{ email: string }>('SELECT email FROM users WHERE is_admin AND email IS NOT NULL')).map((r) => r.email);
  const hour = (o.now ?? new Date()).toISOString().slice(0, 13);
  for (const s of missed) {
    const subject = `Craft alert: ${s.name} (${s.service}) is ${show(s)}, target ${s.kind === 'min' ? '≥' : '≤'} ${s.target}${s.unit === '%' ? '%' : s.unit === 's' ? ' s' : ''}`;
    const text = `${subject}\n\nWhat users feel: ${s.why}\nWindow: ${s.window}${s.sample !== null ? `, based on ${s.sample} events` : ''}.\nSee the back office: /admin/sli`;
    for (const addr of to) {
      await sendEmail(db, { to: addr, subject, text, html: `<p>${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!)).replace(/\n/g, '<br>')}</p>` },
        { kind: 'slo_alert', dedupeKey: `slo:${s.key}:${addr}:${hour}` }).catch(() => {});
    }
  }
  return missed;
}
