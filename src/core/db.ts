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

export const defaultDatabaseUrl = () => process.env.DATABASE_URL ?? 'postgres://aiads:aiads@127.0.0.1:5433/aiads';

/** Connects to Postgres. `schema` isolates a test run inside the same database. */
export function openDb(url: string = defaultDatabaseUrl(), schema: string | undefined = process.env.AIADS_DB_SCHEMA): Db {
  if (schema && !/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid schema name');
  const pool = new pg.Pool({ connectionString: url, max: 10, options: schema ? `-c search_path=${schema},public` : undefined });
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

/** Applies any migration in /migrations that has not run yet. Safe to run on every start. */
export async function migrate(db: Db): Promise<string[]> {
  const dir = migrationsDir();
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  const done = new Set((await db.all<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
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
