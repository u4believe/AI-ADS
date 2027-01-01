/**
 * What the connections service offers: owners' Meta, TikTok and Google Ads connections (sign-in, the chosen account,
 * daily results) and, to other Craft services only, fresh access tokens for publishing. ConnectionsApi is the
 * contract; LocalConnections runs it on the service's own schema; HttpConnections calls the service.
 */
import type { Db } from '../../core/db.ts';
import { serviceClient } from '../../platform/internal.ts';
import { requestId } from '../../platform/observe.ts';
import { commonSlis, pct, sli, type Sli } from '../../platform/slo.ts';
import {
  accessToken, chooseAccount, CONN_LABEL, connectionSetup, ConnectionError, disconnect, finishConnection, startConnection, syncConnection,
  type AdAccount, type ConnPlatform,
} from './connections.ts';

export type { AdAccount, ConnPlatform };

export interface ConnectionInfo {
  platform: ConnPlatform; label: string; status: string; accounts: AdAccount[]; account_id: string | null; account_name: string | null;
  currency: string | null; last_synced_at: string | null; last_error: string | null; access_ends_at: string | null; ends_soon: boolean;
}
export interface AdResultRow { platform: ConnPlatform; ad_id: string; ad_name: string | null; spend_micro: number; impressions: number; clicks: number; results: number }

/** One platform's totals on one day, in the ad account's own currency. */
export interface DayRow { platform: ConnPlatform; day: string; spend_micro: number; results: number }

export interface ConnectionsApi {
  setup(platform: ConnPlatform): Promise<{ ready: boolean; missing: string[] }>;
  start(clientId: string, platform: ConnPlatform, returnTo?: string | null): Promise<string>;
  finish(clientId: string, platform: ConnPlatform, state: string, code: string): Promise<{ accounts: AdAccount[]; returnTo: string | null; accountChosen: boolean }>;
  list(clientId: string): Promise<ConnectionInfo[]>;
  /** Each ad's results over the last 30 days. */
  results(clientId: string): Promise<AdResultRow[]>;
  /** Spend and results per day over the last 30 days. */
  daily(clientId: string): Promise<DayRow[]>;
  choose(clientId: string, platform: ConnPlatform, accountId: string): Promise<void>;
  sync(clientId: string, platform: ConnPlatform): Promise<{ rows: number }>;
  disconnect(clientId: string, platform: ConnPlatform): Promise<void>;
  /** For other Craft services only (publishing, suggestions): a fresh token, recorded with who asked and why. */
  accessToken(clientId: string, platform: ConnPlatform, purpose: string): Promise<{ access_token: string; account_id: string; currency: string | null } | null>;
  slis(): Promise<Sli[]>;
}

/** A refusal with a message the owner can read as it stands. */
export class ConnectionRefusal extends Error {}
const plain = async <T>(fn: () => Promise<T>) => { try { return await fn(); } catch (e) { if (e instanceof ConnectionError) throw new ConnectionRefusal(e.message); throw e; } };
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d === null || d === undefined ? null : String(d));

export class LocalConnections implements ConnectionsApi {
  readonly db: Db;
  private caller: string;
  constructor(db: Db, caller = 'core') { this.db = db; this.caller = caller; }
  async setup(platform: ConnPlatform) { return connectionSetup(platform); }
  start(clientId: string, platform: ConnPlatform, returnTo?: string | null) { return plain(() => startConnection(this.db, clientId, platform, returnTo)); }
  async finish(clientId: string, platform: ConnPlatform, state: string, code: string) {
    const r = await plain(() => finishConnection(this.db, clientId, platform, state, code));
    const chosen = Boolean(await this.db.one('SELECT 1 FROM ad_connections WHERE client_id = ? AND platform = ? AND account_id IS NOT NULL', [clientId, platform]));
    return { ...r, accountChosen: chosen };
  }
  async list(clientId: string) {
    const rows = await this.db.all<any>(
      `SELECT platform, status, accounts, account_id, account_name, currency, last_synced_at, last_error, access_ends_at,
              COALESCE(access_ends_at < now() + interval '10 days', false) AS ends_soon FROM ad_connections WHERE client_id = ?`, [clientId]);
    return rows.map((r) => ({ ...r, label: CONN_LABEL[r.platform as ConnPlatform], last_synced_at: iso(r.last_synced_at), access_ends_at: iso(r.access_ends_at) }));
  }
  async results(clientId: string) {
    const rows = await this.db.all<AdResultRow>(
      `SELECT r.platform, r.ad_id, MAX(r.ad_name) AS ad_name, SUM(r.spend_micro)::bigint AS spend_micro, SUM(r.impressions)::bigint AS impressions, SUM(r.clicks)::bigint AS clicks, SUM(r.results)::float AS results
         FROM connected_ad_results r JOIN ad_connections c ON c.client_id = r.client_id AND c.platform = r.platform AND c.account_id = r.account_id
        WHERE r.client_id = ? AND r.day > current_date - 30 GROUP BY r.platform, r.ad_id ORDER BY SUM(r.spend_micro) DESC LIMIT 200`, [clientId]);
    return rows.map((r) => ({ ...r, spend_micro: Number(r.spend_micro), impressions: Number(r.impressions), clicks: Number(r.clicks), results: Number(r.results) }));
  }
  async daily(clientId: string) {
    const rows = await this.db.all<DayRow>(
      `SELECT r.platform, to_char(r.day, 'YYYY-MM-DD') AS day, SUM(r.spend_micro)::bigint AS spend_micro, SUM(r.results)::float AS results
         FROM connected_ad_results r JOIN ad_connections c ON c.client_id = r.client_id AND c.platform = r.platform AND c.account_id = r.account_id
        WHERE r.client_id = ? AND r.day > current_date - 30 GROUP BY r.platform, r.day ORDER BY r.day`, [clientId]);
    return rows.map((r) => ({ ...r, spend_micro: Number(r.spend_micro), results: Number(r.results) }));
  }
  choose(clientId: string, platform: ConnPlatform, accountId: string) { return plain(() => chooseAccount(this.db, clientId, platform, accountId)); }
  sync(clientId: string, platform: ConnPlatform) { return plain(() => syncConnection(this.db, clientId, platform)); }
  disconnect(clientId: string, platform: ConnPlatform) { return disconnect(this.db, clientId, platform); }
  accessToken(clientId: string, platform: ConnPlatform, purpose: string) { return plain(() => accessToken(this.db, clientId, platform, { caller: this.caller, purpose, requestId: requestId() })); }
  async slis(): Promise<Sli[]> {
    const c = await this.db.one<{ total: number; ok: number }>(
      "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE last_synced_at > now() - interval '36 hours')::int AS ok FROM ad_connections WHERE status = 'connected' AND account_id IS NOT NULL");
    return [
      ...(await commonSlis(this.db, 'connections', { worker: 'connections' })),
      sli({ key: 'connections.fresh_results', service: 'connections', name: 'Connected accounts with results from the last 36 hours', why: 'Owners see old results.', value: pct(c!.ok, c!.total), unit: '%', target: 95, kind: 'min', window: 'now', sample: c!.total }),
    ];
  }
}

// ---- Calling the connections service -------------------------------------------------------------------------------

export class HttpConnections implements ConnectionsApi {
  private call: ReturnType<typeof serviceClient>;
  constructor(base: string, caller = 'core', fetchImpl?: typeof fetch) { this.call = serviceClient(base, caller, fetchImpl); }
  setup(platform: ConnPlatform) { return this.call<{ ready: boolean; missing: string[] }>('POST', '/setup', { platform }); }
  async start(clientId: string, platform: ConnPlatform, returnTo?: string | null) { return (await this.call<{ url: string }>('POST', '/start', { clientId, platform, returnTo: returnTo ?? null })).url; }
  finish(clientId: string, platform: ConnPlatform, state: string, code: string) { return this.call<{ accounts: AdAccount[]; returnTo: string | null; accountChosen: boolean }>('POST', '/finish', { clientId, platform, state, code }); }
  async list(clientId: string) { return (await this.call<{ connections: ConnectionInfo[] }>('POST', '/list', { clientId })).connections; }
  async results(clientId: string) { return (await this.call<{ rows: AdResultRow[] }>('POST', '/results', { clientId })).rows; }
  async daily(clientId: string) { return (await this.call<{ rows: DayRow[] }>('POST', '/daily', { clientId })).rows; }
  async choose(clientId: string, platform: ConnPlatform, accountId: string) { await this.call('POST', '/choose', { clientId, platform, accountId }); }
  sync(clientId: string, platform: ConnPlatform) { return this.call<{ rows: number }>('POST', '/sync', { clientId, platform }); }
  async disconnect(clientId: string, platform: ConnPlatform) { await this.call('POST', '/disconnect', { clientId, platform }); }
  async accessToken(clientId: string, platform: ConnPlatform, purpose: string) { return (await this.call<{ token: any }>('POST', '/token', { clientId, platform, purpose })).token; }
  async slis() { return (await this.call<{ slis: Sli[] }>('POST', '/slis', {})).slis; }
}
