/**
 * The billing service: plans, Paystack, the ledger and AI allowances, with its own schema and login.
 * Run with: npm run billing (PORT, BILLING_DATABASE_URL or DATABASE_URL, REDIS_URL, CRAFT_SERVICE_SECRET).
 */
import { migrate, onCoreServer, openDb, serviceSchemaNames } from '../../core/db.ts';
import { migrationsDir } from '../../core/root.ts';
import { join } from 'node:path';
import { bus } from '../../platform/bus.ts';
import { setServiceName } from '../../platform/observe.ts';
import { startLoops, stopOnSignal } from '../../platform/runner.ts';
import { LocalBilling } from './api.ts';
import { billingHandlers } from './handlers.ts';
import { queuePlanReminders } from './reminders.ts';
import { startBillingServer } from './server.ts';

export const openBillingDb = () =>
  openDb(process.env.BILLING_DATABASE_URL || process.env.DATABASE_URL, serviceSchemaNames().billing, { only: true });

export async function migrateBilling(db = openBillingDb()) {
  return migrate(db, { dir: join(migrationsDir(), 'billing'), schema: serviceSchemaNames().billing });
}

/** Billing's tables arrive from core's migration 021: on a new database, wait for core to start first. */
async function waitForTables(db: ReturnType<typeof openBillingDb>) {
  for (let i = 0; ; i++) {
    if (await db.one("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ledger_entries'")) return;
    if (i === 0) console.log('billing: waiting for core to move the billing tables (start the web app or worker once)…');
    await new Promise((r) => setTimeout(r, 3000));
  }
}

export function billingTimed(db: ReturnType<typeof openBillingDb>) {
  return [{ name: 'plan reminders', everyMs: 60 * 60_000, run: () => queuePlanReminders(db) }];
}

if (import.meta.main) {
  setServiceName('billing');
  const db = openBillingDb();
  // On core's server, billing's tables are moved there by core's migration 021: wait for it, then migrate. On a
  // database of its own, billing creates its tables itself (migrations/billing/000_tables.sql).
  if (onCoreServer(process.env.BILLING_DATABASE_URL)) await waitForTables(db);
  await migrateBilling(db);
  const port = Number(process.env.PORT ?? 4100);
  const server = startBillingServer(new LocalBilling(db), port);
  const loops = startLoops({ service: 'billing', db, bus: bus(), handlers: billingHandlers(db), timed: billingTimed(db) });
  stopOnSignal('billing', { server, stop: [loops], db, bus: bus() });
  console.log(`billing: listening on ${port}${process.env.REDIS_URL ? ', events through Redis' : ' (no REDIS_URL: events stay in this process)'}`);
}
