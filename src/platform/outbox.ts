/**
 * The outbox: a service records an event in its own database, in the same transaction as the change it reports.
 * A relay then hands outbox rows to the event bus and marks them sent. If the relay or the bus is down, events wait
 * in the outbox and go out later, in order; nothing is lost and nothing is sent for a change that rolled back.
 */
import { randomUUID } from 'node:crypto';
import type { Db, Q } from '../core/db.ts';
import type { Bus } from './bus.ts';
import type { Envelope, EventType, Events } from './events.ts';


/** Records an event to send. Call it with the same transaction (q) as the change it reports. */
export async function emit<T extends EventType>(q: Q, source: string, type: T, data: Events[T], id: string = randomUUID()): Promise<string> {
  await q.run('INSERT INTO outbox (id, type, source, data) VALUES (?,?,?,?::jsonb) ON CONFLICT (id) DO NOTHING', [id, type, source, JSON.stringify(data)]);
  return id;
}

/** Sends waiting events to the bus, oldest first. Several relays can run: each row is claimed by one. Returns how many went. */
export async function relay(db: Db, bus: Bus, max = 200): Promise<number> {
  return db.tx(async (q) => {
    const rows = await q.all<{ seq: number; id: string; type: EventType; source: string; data: any; created_at: Date }>(
      'SELECT seq, id, type, source, data, created_at FROM outbox WHERE sent_at IS NULL ORDER BY seq LIMIT ? FOR UPDATE SKIP LOCKED', [max]);
    for (const r of rows) {
      const e: Envelope = { id: r.id, type: r.type, source: r.source, at: r.created_at.toISOString(), data: r.data };
      await bus.publish(e);
      await q.run('UPDATE outbox SET sent_at = now() WHERE seq = ?', [r.seq]);
    }
    return rows.length;
  });
}

/** Sent events are kept for a week for tracing, then removed. */
export const pruneOutbox = (db: Db) => db.run("DELETE FROM outbox WHERE sent_at < now() - interval '7 days'");
