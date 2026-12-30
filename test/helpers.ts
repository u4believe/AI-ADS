/** Test setup: each test file gets its own Postgres schema, dropped at the end. */
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after } from 'node:test';
import pg from 'pg';
import { defaultDatabaseUrl, migrate, openDb, serviceSchemaNames, type Db } from '../src/core/db.ts';
import { migrationsDir } from '../src/core/root.ts';
import { join } from 'node:path';
import { setBilling, setConnections, setLearning, setMedia } from '../src/core/services.ts';
import { LocalConnections } from '../src/services/connections/api.ts';
import { connectionHandlers } from '../src/services/connections/handlers.ts';
import { LocalMedia } from '../src/services/media/api.ts';
import { mediaHandlers } from '../src/services/media/handlers.ts';
import { coreHandlers } from '../src/core/handlers.ts';
import { MemoryBus, setBus } from '../src/platform/bus.ts';
import { pump as pumpEvents } from '../src/platform/runner.ts';
import { LocalBilling } from '../src/services/billing/api.ts';
import { billingHandlers } from '../src/services/billing/handlers.ts';
import { runTool, type Caller, type Platform, type Role } from '../src/core/gate.ts';
import { openPlatform } from '../src/core/platform.ts';
import { seed } from '../src/core/seed.ts';
import { TOOLS } from '../src/core/tools/index.ts';

// Tests never reach the live exchange-rate feed; fx tests pass their own stand-in.
process.env.CRAFT_FX_LIVE ??= 'off';
// Most tests check paid-plan behaviour; plans-off (testing) has its own test.
process.env.AIADS_PLANS ??= 'on';

/**
 * A fresh database for one test file: core's schema and billing's beside it, migrated, with billing running in this
 * process (as on a developer's machine) and events on an in-memory bus. pump() moves the events.
 */
export async function testDb(): Promise<{ db: Db; schema: string; billingDb: Db; billing: LocalBilling; mediaDb: Db; media: LocalMedia; connectionsDb: Db; learningDb: Db; connections: LocalConnections; bus: MemoryBus; pump: (o?: Parameters<typeof coreHandlers>[1]) => Promise<number> }> {
  const schema = `t_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const names = serviceSchemaNames(schema);
  const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  const db = openDb(defaultDatabaseUrl(), schema);
  const billingDb = openDb(defaultDatabaseUrl(), names.billing, { only: true });
  const mediaDb = openDb(defaultDatabaseUrl(), names.media, { only: true });
  const connectionsDb = openDb(defaultDatabaseUrl(), names.connections, { only: true });
  const learningDb = openDb(defaultDatabaseUrl(), names.learning, { only: true });
  // Registered before migrating, so a failed setup still closes the pools and the run exits.
  after(async () => {
    await db.close();
    await billingDb.close();
    await mediaDb.close();
    await connectionsDb.close();
    await learningDb.close();
    const c = new pg.Client({ connectionString: defaultDatabaseUrl() });
    await c.connect();
    for (const n of [schema, names.billing, names.media, names.connections, names.learning]) await c.query(`DROP SCHEMA IF EXISTS ${n} CASCADE`);
    await c.end();
  });
  await migrate(db, { names });
  await migrate(billingDb, { dir: join(migrationsDir(), 'billing'), schema: names.billing, names });
  await migrate(mediaDb, { dir: join(migrationsDir(), 'media'), schema: names.media, names });
  await migrate(learningDb, { dir: join(migrationsDir(), 'learning'), schema: names.learning, names });
  setLearning(learningDb);
  const billing = new LocalBilling(billingDb);
  setBilling(billing, billingDb);
  const media = new LocalMedia(mediaDb);
  setMedia(media, mediaDb);
  await migrate(connectionsDb, { dir: join(migrationsDir(), 'connections'), schema: names.connections, names });
  const connections = new LocalConnections(connectionsDb);
  setConnections(connections, connectionsDb);
  const bus = new MemoryBus();
  setBus(bus);
  const pump = (o: Parameters<typeof coreHandlers>[1] = {}) => pumpEvents([
    { service: 'core', db, handlers: coreHandlers(db, o) },
    { service: 'billing', db: billingDb, handlers: billingHandlers(billingDb) },
    { service: 'media', db: mediaDb, handlers: mediaHandlers(mediaDb) },
    { service: 'connections', db: connectionsDb, handlers: connectionHandlers(connectionsDb) },
  ], bus);
  return { db, schema, billingDb, billing, mediaDb, media, connectionsDb, learningDb, connections, bus, pump };
}

/** A platform with the demo business seeded and a second, competing business with no plan. */
export async function setup() {
  const t = await testDb();
  const p = openPlatform(t.db);
  await seed(p, 'demo');
  await t.db.run("INSERT INTO businesses (id, name) VALUES ('rival', 'Rival')");
  return { ...p, ...t };
}

export const as = (role: Role, clientId = 'demo'): Caller => ({ clientId, role });

export async function ok(p: Platform, caller: Caller, tool: string, input: Record<string, unknown> = {}): Promise<any> {
  const out = await runTool(p, TOOLS, caller, tool, TOOLS.get(tool)?.changes ? { request_id: randomUUID(), ...input } : input);
  assert.ok(out.ok, out.ok ? '' : `${tool} was refused: ${out.message}`);
  return out.result;
}

export async function refused(p: Platform, caller: Caller, tool: string, input: Record<string, unknown> = {}): Promise<string> {
  const out = await runTool(p, TOOLS, caller, tool, TOOLS.get(tool)?.changes ? { request_id: randomUUID(), ...input } : input);
  assert.ok(!out.ok, `${tool} should have been refused`);
  return out.message;
}

export { angles, fakeHook, fakeProvider, offers } from '../src/core/ai/fake.ts';
