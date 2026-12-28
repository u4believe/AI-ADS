/**
 * How core reaches the other services. With BILLING_URL set, billing is a separate service called over the private
 * network; without it (a developer's machine, tests, or a small deployment), billing runs inside this process against
 * its own schema. Either way core only sees the BillingApi contract and never billing's tables.
 */
import type { Db } from './db.ts';
import { HttpBilling, LocalBilling, type BillingApi } from '../services/billing/api.ts';
import { migrateBilling, openBillingDb } from '../services/billing/main.ts';
import { HttpMedia, LocalMedia, type MediaApi } from '../services/media/api.ts';
import { migrateMedia, openMediaDb } from '../services/media/main.ts';
import { HttpConnections, LocalConnections, type ConnectionsApi } from '../services/connections/api.ts';
import { migrateConnections, openConnectionsDb } from '../services/connections/main.ts';

let currentConnections: ConnectionsApi | undefined;
let localConnectionsDbConn: Db | undefined;
export const connectionsIsLocal = () => !process.env.CONNECTIONS_URL;
/** The connections service's own database connection, for one-process mode only. */
export function localConnectionsDb(): Db {
  localConnectionsDbConn ??= openConnectionsDb();
  return localConnectionsDbConn;
}
/** Owners' ad-account connections and their tokens: over the network with CONNECTIONS_URL, otherwise in this process. */
export function connections(): ConnectionsApi {
  currentConnections ??= process.env.CONNECTIONS_URL ? new HttpConnections(process.env.CONNECTIONS_URL) : new LocalConnections(localConnectionsDb());
  return currentConnections;
}
export function setConnections(c: ConnectionsApi | undefined, db?: Db) { currentConnections = c; if (db) localConnectionsDbConn = db; }

let current: BillingApi | undefined;
let localDb: Db | undefined;
let currentMedia: MediaApi | undefined;
let localMediaDbConn: Db | undefined;

export const mediaIsLocal = () => !process.env.MEDIA_URL;

/** Media's own database connection, for one-process mode only. */
export function localMediaDb(): Db {
  localMediaDbConn ??= openMediaDb();
  return localMediaDbConn;
}

/** The media service (creative studio and banners): over the network with MEDIA_URL, otherwise in this process. */
export function media(): MediaApi {
  currentMedia ??= process.env.MEDIA_URL ? new HttpMedia(process.env.MEDIA_URL) : new LocalMedia(localMediaDb());
  return currentMedia;
}

/** For tests: use this media service. */
export function setMedia(m: MediaApi | undefined, db?: Db) { currentMedia = m; if (db) localMediaDbConn = db; }

export const billingIsLocal = () => !process.env.BILLING_URL;

/** Billing's own database connection, for one-process mode only. */
export function localBillingDb(): Db {
  localDb ??= openBillingDb();
  return localDb;
}

export function billing(): BillingApi {
  current ??= process.env.BILLING_URL ? new HttpBilling(process.env.BILLING_URL) : new LocalBilling(localBillingDb());
  return current;
}

/** For tests: use this billing (usually a LocalBilling on the test's own schema). */
export function setBilling(b: BillingApi | undefined, db?: Db) { current = b; if (db) localDb = db; }

/** In one-process mode, billing's and media's migrations run with core's. */
export async function migrateLocalServices(): Promise<void> {
  if (billingIsLocal()) await migrateBilling(localBillingDb());
  if (mediaIsLocal()) await migrateMedia(localMediaDb());
  if (connectionsIsLocal()) await migrateConnections(localConnectionsDb());
}

/** Core's migrations, then (in one-process mode) billing's. What every entry point runs on start. */
export async function migrateAll(db: Db): Promise<void> {
  const { migrate } = await import('./db.ts');
  await migrate(db);
  await migrateLocalServices();
}
