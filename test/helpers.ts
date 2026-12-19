/** Test setup: each test file gets its own Postgres schema, dropped at the end. */
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after } from 'node:test';
import pg from 'pg';
import { defaultDatabaseUrl, migrate, openDb, type Db } from '../src/core/db.ts';
import { runTool, type Caller, type Platform, type Role } from '../src/core/gate.ts';
import { openPlatform } from '../src/core/platform.ts';
import { seed } from '../src/core/seed.ts';
import { TOOLS } from '../src/core/tools/index.ts';

// Tests never reach the live exchange-rate feed; fx tests pass their own stand-in.
process.env.CRAFT_FX_LIVE ??= 'off';
// Most tests check paid-plan behaviour; plans-off (testing) has its own test.
process.env.AIADS_PLANS ??= 'on';

export async function testDb(): Promise<{ db: Db; schema: string }> {
  const schema = `t_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: defaultDatabaseUrl() });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  const db = openDb(defaultDatabaseUrl(), schema);
  // Registered before migrating, so a failed setup still closes the pool and the run exits.
  after(async () => {
    await db.close();
    const c = new pg.Client({ connectionString: defaultDatabaseUrl() });
    await c.connect();
    await c.query(`DROP SCHEMA ${schema} CASCADE`);
    await c.end();
  });
  await migrate(db);
  return { db, schema };
}

/** A platform with the demo business seeded and a second, competing business with no plan. */
export async function setup(): Promise<Platform & { schema: string }> {
  const { db, schema } = await testDb();
  const p = openPlatform(db);
  await seed(p, 'demo');
  await db.run("INSERT INTO businesses (id, name) VALUES ('rival', 'Rival')");
  return { ...p, schema };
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
