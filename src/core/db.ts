import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { join } from 'node:path';
import { migrationsDir } from './root.ts';

// Counts and money come back as numbers, not strings. Kobo and micro-dollar totals stay far below 2^53.
pg.types.setTypeParser(20, Number);

/** Anything that can run a query: the pool, or one open transaction. SQL uses ? placeholders. */
export interface Q {
  all<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Returns the number of rows changed. */
  run(sql: string, params?: unknown[]): Promise<number>;
  /** Runs trusted SQL as written: several statements, no parameters. For migrations. */
  exec(sql: string): Promise<void>;
}

const numbered = (sql: string) => {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
};
// node-postgres would turn a JS array into a Postgres array; our array and object parameters are always JSON.
// Dates and binary data (Buffers, for bytea columns) go through as they are.
const encode = (params: unknown[] = []) =>
  params.map((p) => (p !== null && typeof p === 'object' && !(p instanceof Date) && !Buffer.isBuffer(p) ? JSON.stringify(p) : p));

function wrap(runner: { query: (sql: string, params?: unknown[]) => Promise<pg.QueryResult> }): Q {
  return {
    all: async (sql, params) => (await runner.query(numbered(sql), encode(params))).rows,
    one: async (sql, params) => (await runner.query(numbered(sql), encode(params))).rows[0],
    run: async (sql, params) => (await runner.query(numbered(sql), encode(params))).rowCount ?? 0,
    exec: async (sql) => void (await runner.query(sql)),
  };
}

export interface Db extends Q {
  /** Runs fn in one transaction: everything it does is saved together, or not at all. */
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * The most connections one program opens to one database (AIADS_DB_POOL). With every service running on its own, the
 * sum over all programs and copies must stay under the database's limit, so set it low there: see docs/railway.md.
 */
export function poolSize(raw: string | undefined = process.env.AIADS_DB_POOL): number {
  const n = Math.floor(Number(raw));
  return n >= 2 ? Math.min(n, 100) : 10;
}

export const defaultDatabaseUrl = () => process.env.DATABASE_URL ?? 'postgres://aiads:aiads@127.0.0.1:5433/aiads';

/**
 * Connects to Postgres. `schema` isolates a test run inside the same database. A service other than core passes
 * `{ only: true }`: its connection sees its own schema and nothing else, so it cannot read another service's tables.
 */
export function openDb(url: string = defaultDatabaseUrl(), schema: string | undefined = process.env.AIADS_DB_SCHEMA, o: { only?: boolean; max?: number } = {}): Db {
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid schema name');
  const searchPath = schema ? (o.only ? schema : `${schema},public`) : undefined;
  const pool = new pg.Pool({ connectionString: url, max: o.max ?? poolSize(), options: searchPath ? `-c search_path=${searchPath}` : undefined });
  return {
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/**
 * Applies any migration not run yet. Safe to run on every start. Core's migrations are in /migrations; another
 * service's in /migrations/<service>, recorded in its own schema. In the SQL, {{billing}}, {{media}}, {{learning}} and {{core}}
 * stand for those services' schema names (test runs use their own names).
 */
export async function migrate(db: Db, o: { dir?: string; schema?: string; names?: Record<string, string> } = {}): Promise<string[]> {
  const dir = o.dir ?? migrationsDir();
  const names: Record<string, string> = o.names ?? serviceSchemaNames();
  const fill = (sql: string) => sql.replace(/\{\{(billing|media|connections|learning|core)\}\}/g, (_, k: string) => `"${names[k]}"`);
  if (o.schema) await db.exec(`CREATE SCHEMA IF NOT EXISTS "${o.schema}"`);
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await db.all<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const sql = fill(readFileSync(join(dir, file), 'utf8'));
    // The web app and the worker both migrate on start: a lock makes the second wait, then see the file is done.
    const ran = await db.tx(async (q) => {
      await q.run('SELECT pg_advisory_xact_lock(7104202)');
      if (await q.one('SELECT 1 FROM schema_migrations WHERE name = ?', [file])) return false;
      await q.exec(sql);
      await q.run('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
      return true;
    });
    if (ran) applied.push(file);
  }
  return applied;
}

export const now = (): string => new Date().toISOString();

/**
 * Whether a service's database address points at core's database server (the shared setup), whatever login it uses.
 * A service on a database of its own creates its own tables; on the shared server it waits for core to move them.
 */
export function onCoreServer(serviceUrl: string | undefined, coreUrl: string | undefined = process.env.DATABASE_URL): boolean {
  const key = (u: string | undefined) => {
    try { const x = new URL(u ?? defaultDatabaseUrl()); return `${x.hostname}:${x.port || '5432'}${x.pathname}`; } catch { return u ?? ''; }
  };
  return key(serviceUrl || coreUrl) === key(coreUrl);
}

/**
 * The schema each service keeps its tables in. Core uses the connection's default (public in production, or the test
 * run's schema); billing and media use "billing" and "media", or "<test schema>_billing" and so on in a test run.
 */
export function serviceSchemaNames(base: string | undefined = process.env.AIADS_DB_SCHEMA): Record<'core' | 'billing' | 'media' | 'connections' | 'learning', string> {
  return { core: base ?? 'public', billing: base ? `${base}_billing` : 'billing', media: base ? `${base}_media` : 'media', connections: base ? `${base}_connections` : 'connections',
    learning: base ? `${base}_learning` : 'learning' };
}
