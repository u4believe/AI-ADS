/**
 * The connections service: owners' Meta, TikTok and Google Ads connections and their encrypted tokens, kept apart from
 * everything else. Run with: npm run connections (PORT, CONNECTIONS_DATABASE_URL or DATABASE_URL, REDIS_URL,
 * CRAFT_SERVICE_SECRET, AIADS_TOKEN_KEY, and the platforms' app ids and secrets).
 */
import { join } from 'node:path';
import { migrate, onCoreServer, openDb, serviceSchemaNames, type Db } from '../../core/db.ts';
import { migrationsDir } from '../../core/root.ts';
import { bus } from '../../platform/bus.ts';
import { setServiceName } from '../../platform/observe.ts';
import { startLoops, stopOnSignal } from '../../platform/runner.ts';
import { partitionUpkeep, RESULTS_MONTHS } from '../../platform/partitions.ts';
import { LocalConnections } from './api.ts';
import { syncAllConnections } from './connections.ts';
import { connectionHandlers } from './handlers.ts';
import { startConnectionsServer } from './server.ts';

export const openConnectionsDb = () => openDb(process.env.CONNECTIONS_DATABASE_URL || process.env.DATABASE_URL, serviceSchemaNames().connections, { only: true });
export const migrateConnections = (db: Db) => migrate(db, { dir: join(migrationsDir(), 'connections'), schema: serviceSchemaNames().connections });

/** Once a day: each connected account's results. */
export const connectionsTimed = (db: Db) => [
  partitionUpkeep(db, 'connected_ad_results', RESULTS_MONTHS),
  { name: 'daily results', everyMs: 24 * 60 * 60_000, run: () => syncAllConnections(db) },
];

if (import.meta.main) {
  setServiceName('connections');
  const db = openConnectionsDb();
  // On core's server, the tables arrive from core's migration 024: wait for them. On its own database, the service
  // creates them itself (migrations/connections/000_tables.sql).
  if (onCoreServer(process.env.CONNECTIONS_DATABASE_URL)) {
    for (let i = 0; !(await db.one("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ad_connections'").catch(() => undefined)); i++) {
      if (i === 0) console.log('connections: waiting for core to move the connection tables (start the web app or worker once)…');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await migrateConnections(db);
  const port = Number(process.env.PORT ?? 4400);
  const server = startConnectionsServer(new LocalConnections(db), port);
  const loops = startLoops({ service: 'connections', db, bus: bus(), handlers: connectionHandlers(db), timed: connectionsTimed(db) });
  stopOnSignal('connections', { server, stop: [loops], db, bus: bus() });
  console.log(`connections: listening on ${port}`);
}
