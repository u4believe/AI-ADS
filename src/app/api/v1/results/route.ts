import { CONN_LABEL, type ConnPlatform } from '../../../../core/connections.ts';
import { ok, requireApiSession, route } from '../../../../web/api.ts';
import { db } from '../../../../web/server.ts';

/** Connected ad accounts and each ad's results over the last 30 days (spend in naira, or the account's currency). */
export const GET = route(async (req) => {
  const s = await requireApiSession(req);
  const d = await db();
  const accounts = await d.all<{ platform: ConnPlatform; status: string; account_name: string | null; currency: string | null; last_synced_at: Date | null; ends_soon: boolean }>(
    `SELECT platform, status, account_name, currency, last_synced_at, COALESCE(access_ends_at < now() + interval '10 days', false) AS ends_soon FROM ad_connections WHERE client_id = ?`, [s.clientId]);
  const ads = await d.all<{ platform: ConnPlatform; ad_id: string; ad_name: string | null; spend_micro: number; impressions: number; clicks: number; results: number }>(
    `SELECT r.platform, r.ad_id, MAX(r.ad_name) AS ad_name, SUM(r.spend_micro)::bigint AS spend_micro, SUM(r.impressions)::bigint AS impressions, SUM(r.clicks)::bigint AS clicks, SUM(r.results)::float AS results
       FROM connected_ad_results r JOIN ad_connections c ON c.client_id = r.client_id AND c.platform = r.platform AND c.account_id = r.account_id
      WHERE r.client_id = ? AND r.day > current_date - 30 GROUP BY r.platform, r.ad_id ORDER BY SUM(r.spend_micro) DESC LIMIT 200`, [s.clientId]);
  return ok({
    accounts: accounts.map((a) => ({ ...a, label: CONN_LABEL[a.platform] })),
    ads: ads.map((a) => {
      const spend = Number(a.spend_micro) / 1_000_000;
      return { ...a, spend: Math.round(spend * 100) / 100, spend_micro: undefined, impressions: Number(a.impressions), clicks: Number(a.clicks),
        cost_per_result: a.results > 0 ? Math.round((spend / a.results) * 100) / 100 : null };
    }),
  });
});
