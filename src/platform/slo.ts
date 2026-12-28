/**
 * Craft's service level objectives (pilot targets: review them after a month of real data) and the shape of a
 * measured SLI. Each service measures its own SLIs from its own tables (src/core/sli.ts, billing's and media's
 * api.ts); the back office shows them together (/admin/sli) and the worker emails the admins when one is missed.
 */
import type { Db } from '../core/db.ts';

export interface Sli {
  key: string;
  service: string;
  name: string;
  /** What users feel when this slips. */
  why: string;
  value: number | null;
  unit: '%' | 's' | 'count';
  target: number;
  /** The target is met when value >= target ('min') or value <= target ('max'). */
  kind: 'min' | 'max';
  window: string;
  /** How many events the value is based on (null for a single reading). */
  sample: number | null;
  ok: boolean | null;
}

/** Too few events to judge: shown, but never alerted on. */
export const MIN_SAMPLE = 20;

export function sli(o: Omit<Sli, 'ok'>): Sli {
  const judged = o.value !== null && (o.sample === null || o.sample >= MIN_SAMPLE);
  return { ...o, ok: judged ? (o.kind === 'min' ? o.value! >= o.target : o.value! <= o.target) : null };
}

const pct = (good: number, total: number) => (total > 0 ? Math.round((good / total) * 10_000) / 100 : null);
export { pct };

/** SLIs every service shares: its API's availability and speed, how far behind its events are, and whether it is alive. */
export async function commonSlis(db: Db, service: string, o: { worker?: string; routes?: string[] } = {}): Promise<Sli[]> {
  const routes = o.routes ?? ['internal', 'public', 'api_v1'];
  const s = await db.one<{ total: number; errors: number; slow: number }>(
    `SELECT COALESCE(SUM(total), 0)::int AS total, COALESCE(SUM(errors), 0)::int AS errors, COALESCE(SUM(slow), 0)::int AS slow
       FROM http_stats WHERE minute > now() - interval '7 days' AND route = ANY (?::text[])`, [`{${routes.join(',')}}`]);
  const lag = await db.one<{ s: number | null }>("SELECT EXTRACT(EPOCH FROM now() - MIN(created_at))::int AS s FROM outbox WHERE sent_at IS NULL");
  const out: Sli[] = [
    sli({ key: `${service}.availability`, service, name: 'Requests answered without a server error', why: 'Screens and the app fail.', value: pct(s!.total - s!.errors, s!.total), unit: '%', target: 99.5, kind: 'min', window: '7 days', sample: s!.total }),
    sli({ key: `${service}.latency`, service, name: 'Requests answered within 1.5 s', why: 'Craft feels slow on a phone.', value: pct(s!.total - s!.slow, s!.total), unit: '%', target: 95, kind: 'min', window: '7 days', sample: s!.total }),
    sli({ key: `${service}.event_lag`, service, name: 'Oldest event still waiting to be sent', why: 'Costs, reminders and deletions arrive late.', value: lag?.s ?? 0, unit: 's', target: 60, kind: 'max', window: 'now', sample: null }),
  ];
  if (o.worker) {
    const hb = await db.one<{ s: number | null }>('SELECT EXTRACT(EPOCH FROM now() - MAX(beat_at))::int AS s FROM heartbeats WHERE service = ?', [o.worker]);
    out.push(sli({ key: `${service}.worker_alive`, service, name: 'Seconds since the worker last checked in', why: 'Nothing in the background runs: campaigns, pictures, emails.', value: hb?.s ?? null, unit: 's', target: 120, kind: 'max', window: 'now', sample: null }));
  }
  return out;
}
