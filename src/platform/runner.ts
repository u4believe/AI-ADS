/**
 * The background loops every service runs: send its outbox to the bus, take its events from the bus, and its timed
 * jobs. Errors are logged and the loop carries on; nothing here can stop the service.
 */
import type { Server } from 'node:http';
import type { Db } from '../core/db.ts';
import type { Bus, Handlers } from './bus.ts';
import { pruneInbox } from './inbox.ts';
import { pruneOutbox, relay } from './outbox.ts';
import { flushStats, heartbeat } from './observe.ts';

export interface Timed { name: string; everyMs: number; run: () => Promise<unknown> }

export function startLoops(o: { service: string; db: Db; bus: Bus; handlers: Handlers; timed?: Timed[] }): { stop: () => Promise<void> } {
  let running = true;
  const log = (what: string, err: unknown) => console.error(`${o.service}: ${what} failed:`, err instanceof Error ? err.message : err);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const relayLoop = (async () => {
    while (running) {
      const sent = await relay(o.db, o.bus).catch((err) => { log('sending events', err); return 0; });
      if (!sent) await sleep(500);
    }
  })();
  const consumeLoop = (async () => {
    while (running) {
      const n = await o.bus.poll(o.service, o.handlers, 2000).catch((err) => { log('receiving events', err); return -1; });
      if (n <= 0) await sleep(n < 0 ? 2000 : 250);
    }
  })();
  const timed = [...(o.timed ?? []),
    { name: 'tidy events', everyMs: 24 * 60 * 60_000, run: () => Promise.all([pruneOutbox(o.db), pruneInbox(o.db), o.db.run("DELETE FROM http_stats WHERE minute < now() - interval '35 days'")]) },
    { name: 'request counts', everyMs: 60_000, run: () => flushStats(o.db) },
    { name: 'heartbeat', everyMs: 30_000, run: () => heartbeat(o.db, o.service) },
  ];
  const timers = timed.map((t) => {
    const go = () => t.run().catch((err) => log(t.name, err));
    void go();
    return setInterval(go, t.everyMs);
  });
  return {
    async stop() {
      running = false;
      timers.forEach(clearInterval);
      await Promise.all([relayLoop, consumeLoop]);
    },
  };
}

/**
 * Stops a service cleanly when the host asks (SIGTERM on every Railway deploy, Ctrl+C on a computer): no new requests,
 * the work in hand finishes, then the connections close. Exits anyway after `graceMs`, so a stuck job cannot hold it.
 */
export function stopOnSignal(service: string, o: { server?: Server; stop?: { stop: () => Promise<void> }[]; db?: Db; bus?: Bus; graceMs?: number }): void {
  let stopping = false;
  const go = async () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(0), o.graceMs ?? 25_000).unref();
    const closed = new Promise<void>((r) => (o.server ? o.server.close(() => r()) : r()));
    o.server?.closeIdleConnections();
    await Promise.all([closed, ...(o.stop ?? []).map((s) => s.stop())]).catch((err) => console.error(`${service}: stopping:`, err));
    await Promise.all([o.db?.close(), o.bus?.close()]).catch(() => {});
    console.log(`${service}: stopped`);
    process.exit(0);
  };
  process.on('SIGTERM', go);
  process.on('SIGINT', go);
}

/** One round of sending and receiving, for tests and one-shot scripts: returns how many events moved. */
export async function pump(parts: { service: string; db: Db; handlers: Handlers }[], bus: Bus): Promise<number> {
  let total = 0;
  for (let round = 0; round < 10; round++) {
    let moved = 0;
    for (const p of parts) moved += await relay(p.db, bus);
    for (const p of parts) moved += await bus.poll(p.service, p.handlers, 0);
    total += moved;
    if (!moved) break;
  }
  return total;
}
