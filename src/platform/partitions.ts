/**
 * Tables split by month (Postgres range partitions): the AI request logs and connected accounts' daily results.
 * Each day, the services make sure the next months exist and drop the months older than their retention, which takes
 * a moment however many rows a month holds. Partitions are named <table>_pYYYYMM; <table>_p_default catches anything
 * outside them.
 */
import type { Db } from '../core/db.ts';
import { log } from './observe.ts';

const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const tag = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const NAME = /^[a-z_][a-z0-9_]*$/;

/** Makes sure this month and the next `ahead` months have their partitions. Returns how many it made. */
export async function ensurePartitions(db: Db, table: string, ahead = 3, now = new Date()): Promise<number> {
  if (!NAME.test(table)) throw new Error('Bad table name');
  let made = 0;
  for (let i = 0; i <= ahead; i++) {
    const from = addMonths(monthStart(now), i);
    const name = `${table}_p${tag(from)}`;
    if (await db.one('SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = ? AND n.nspname = current_schema()', [name])) continue;
    try {
      await db.exec(`CREATE TABLE "${name}" PARTITION OF "${table}" FOR VALUES FROM ('${ymd(from)}') TO ('${ymd(addMonths(from, 1))}')`);
      made++;
    } catch (err) {
      // Rows for that month already sit in the default partition (a clock far off): leave them, say so.
      log('warn', `Could not add partition ${name}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return made;
}

/** Drops whole months older than `keepMonths` (this month counts as one). Returns the partitions dropped. */
export async function dropExpiredPartitions(db: Db, table: string, keepMonths: number, now = new Date()): Promise<string[]> {
  if (!NAME.test(table)) throw new Error('Bad table name');
  if (!(keepMonths >= 1)) return [];
  const oldestKept = tag(addMonths(monthStart(now), -(keepMonths - 1)));
  const parts = await db.all<{ name: string }>(
    `SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_class p ON p.oid = i.inhparent
       JOIN pg_namespace n ON n.oid = p.relnamespace WHERE p.relname = ? AND n.nspname = current_schema()`, [table]);
  const dropped: string[] = [];
  for (const { name } of parts) {
    const m = new RegExp(`^${table}_p(\\d{6})$`).exec(name);
    if (m && m[1] < oldestKept) { await db.exec(`DROP TABLE "${name}"`); dropped.push(name); }
  }
  if (dropped.length) log('info', `Dropped ${dropped.length} expired month(s) of ${table}`, { partitions: dropped });
  return dropped;
}

/** Retention, in months: the AI request logs (AIADS_AI_LOG_MONTHS, default 13) and daily ad results (AIADS_RESULTS_MONTHS, default 25). */
export const AI_LOG_MONTHS = () => Number(process.env.AIADS_AI_LOG_MONTHS ?? 13);
export const RESULTS_MONTHS = () => Number(process.env.AIADS_RESULTS_MONTHS ?? 25);

/** The daily upkeep of one partitioned table. */
export const partitionUpkeep = (db: Db, table: string, keepMonths: () => number) => ({
  name: `${table} months`, everyMs: 24 * 60 * 60_000,
  run: async () => { await ensurePartitions(db, table); await dropExpiredPartitions(db, table, keepMonths()); },
});
