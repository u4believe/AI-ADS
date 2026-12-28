/**
 * The inbox: a receiving service remembers each event it has handled, in the same transaction as what the event made
 * it do. An event delivered twice (the bus guarantees at least once) is then handled once.
 */
import type { Db, Q } from '../core/db.ts';
import type { Envelope } from './events.ts';


/** Runs fn for this event unless it was handled before. Returns false for a repeat. */
export async function once(db: Db, e: Envelope, fn: (q: Q) => Promise<void>): Promise<boolean> {
  return db.tx(async (q) => {
    const fresh = await q.run('INSERT INTO inbox (event_id, type) VALUES (?,?) ON CONFLICT DO NOTHING', [e.id, e.type]);
    if (!fresh) return false;
    await fn(q);
    return true;
  });
}

export const pruneInbox = (db: Db) => db.run("DELETE FROM inbox WHERE handled_at < now() - interval '30 days'");
