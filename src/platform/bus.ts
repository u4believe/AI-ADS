/**
 * The event bus between services. In production: Redis Streams (REDIS_URL), one stream that every service reads
 * through its own consumer group, so each service gets every event and several copies of a service share the work.
 * Delivery is at least once: a handler that fails leaves the event pending, it is retried, and after
 * MAX_DELIVERIES tries it goes to a dead-letter stream for a person to look at. Receivers use the inbox
 * (src/platform/inbox.ts) so a retried event has its effect once.
 *
 * Without REDIS_URL (a developer's machine running everything in one process, and the tests), MemoryBus does the
 * same within the process.
 */
import { createClient } from 'redis';
import type { Envelope, EventType } from './events.ts';

export type Handler = (e: Envelope) => Promise<void>;
export type Handlers = Partial<Record<EventType, Handler>>;

export interface Bus {
  publish(e: Envelope): Promise<void>;
  /** Delivers waiting events to this group's handlers once; returns how many were handled. */
  poll(group: string, handlers: Handlers, waitMs?: number): Promise<number>;
  close(): Promise<void>;
}

export const STREAM = 'craft:events';
export const DEAD = 'craft:events:dead';
export const MAX_DELIVERIES = 8;

// ---- In one process ------------------------------------------------------------------------------------------------

export class MemoryBus implements Bus {
  readonly events: Envelope[] = [];
  readonly dead: { group: string; event: Envelope; error: string }[] = [];
  private cursors = new Map<string, number>();
  private tries = new Map<string, number>();

  async publish(e: Envelope) { this.events.push(e); }

  async poll(group: string, handlers: Handlers): Promise<number> {
    let done = 0;
    for (let i = this.cursors.get(group) ?? 0; i < this.events.length; i++) {
      const e = this.events[i];
      const h = handlers[e.type];
      if (h) {
        try {
          await h(e);
          done++;
        } catch (err) {
          const key = `${group}:${e.id}`;
          const n = (this.tries.get(key) ?? 0) + 1;
          this.tries.set(key, n);
          if (n < MAX_DELIVERIES) { this.cursors.set(group, i); return done; }   // retried on the next poll
          this.dead.push({ group, event: e, error: err instanceof Error ? err.message : String(err) });
        }
      }
      this.cursors.set(group, i + 1);
    }
    return done;
  }

  async close() {}
}

// ---- Redis Streams -------------------------------------------------------------------------------------------------

type Redis = ReturnType<typeof createClient>;

export class RedisBus implements Bus {
  private ready: Promise<Redis>;
  private reader: Promise<Redis>;
  private groups = new Set<string>();
  private consumer = `${process.env.RAILWAY_REPLICA_ID ?? process.pid}`;

  constructor(url: string) {
    const connect = () => { const c = createClient({ url }); c.on('error', (err) => console.error('Redis:', err.message)); return c.connect(); };
    this.ready = connect() as Promise<Redis>;
    // A blocking read holds its connection, so reads get their own.
    this.reader = connect() as Promise<Redis>;
  }

  async publish(e: Envelope) {
    const r = await this.ready;
    await r.xAdd(STREAM, '*', { id: e.id, type: e.type, body: JSON.stringify(e) }, { TRIM: { strategy: 'MAXLEN', strategyModifier: '~', threshold: 200_000 } });
  }

  private async group(group: string) {
    if (this.groups.has(group)) return;
    const r = await this.ready;
    try {
      // A new group starts from the beginning of the stream, so a service added later still sees what it missed.
      await r.xGroupCreate(STREAM, group, '0', { MKSTREAM: true });
    } catch (err) {
      if (!String((err as Error).message).includes('BUSYGROUP')) throw err;
    }
    this.groups.add(group);
  }

  async poll(group: string, handlers: Handlers, waitMs = 2000): Promise<number> {
    await this.group(group);
    const r = await this.ready;
    const reader = await this.reader;
    // Events another copy of this service took and never finished (it crashed, or the handler failed) come back after a minute.
    const stale = await r.xAutoClaim(STREAM, group, this.consumer, 60_000, '0-0', { COUNT: 50 });
    const fresh = await reader.xReadGroup(group, this.consumer, { key: STREAM, id: '>' }, { COUNT: 50, BLOCK: waitMs });
    const messages = [...(stale?.messages ?? []), ...((fresh as any)?.[0]?.messages ?? [])].filter(Boolean) as { id: string; message: Record<string, string> }[];
    let done = 0;
    for (const m of messages) {
      const e = JSON.parse(m.message.body) as Envelope;
      const h = handlers[e.type];
      try {
        if (h) { await h(e); done++; }
        await r.xAck(STREAM, group, m.id);
      } catch (err) {
        const pending = await r.xPendingRange(STREAM, group, m.id, m.id, 1);
        const tries = Number((pending?.[0] as any)?.deliveriesCounter ?? 1);
        console.error(`Event ${e.type} ${e.id} failed in ${group} (try ${tries}): ${err instanceof Error ? err.message : String(err)}`);
        if (tries >= MAX_DELIVERIES) {
          await r.xAdd(DEAD, '*', { group, body: m.message.body, error: String(err instanceof Error ? err.message : err).slice(0, 1000) });
          await r.xAck(STREAM, group, m.id);
        }
      }
    }
    return done;
  }

  async close() {
    await Promise.all([this.ready, this.reader].map((p) => p.then((c) => c.quit()).catch(() => {})));
  }
}

let shared: Bus | undefined;
/** The bus for this process: Redis when REDIS_URL is set, otherwise in memory. */
export function bus(): Bus {
  shared ??= process.env.REDIS_URL ? new RedisBus(process.env.REDIS_URL) : new MemoryBus();
  return shared;
}
export const setBus = (b: Bus | undefined) => { shared = b; };
