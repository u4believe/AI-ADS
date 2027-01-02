/**
 * Website ads through Google Ads, set up by Craft: a paused Display campaign with one ad group per chosen website
 * (targeting exactly that site), each with a responsive display ad made from the owner's banner set and the brief's
 * words, and its own tracked link — for WhatsApp, a pre-filled first message with a short code per site, so the owner
 * can count chats per site straight from WhatsApp, with no analytics or ad server.
 *
 * Google Ads API v26 (developers.google.com/google-ads/api): campaign advertisingChannelType DISPLAY, status PAUSED,
 * targetSpend (maximise clicks), networkSettings for the Display Network; responsive display ads need marketingImages
 * (1.91:1, at least 600×314), squareMarketingImages (1:1, at least 300×300), headlines (up to 30 characters),
 * longHeadline (90), descriptions (90), businessName (25). Placement criteria (placement.url) and the weekly per-ad-group
 * report are standard Google Ads API fields; check them on the first real run.
 */
import { connections, media } from '../services.ts';
import type { Db } from '../db.ts';
import { destinationUrl, phoneDigits } from './destination.ts';
import { gaCall, PublishError } from '../publish.ts';
import { open } from '../secrets.ts';

export interface DisplaySettings {
  sites: string[];
  banner_set_id: number;
  daily_budget: number;
  start_date: string;
  /** channel: a WhatsApp group or channel, or Telegram. Those links carry no code, so joins cannot be counted per site. */
  destination: 'whatsapp' | 'website' | 'channel';
  whatsapp_number?: string;
  website_url?: string;
  channel_url?: string;
}

/** A short code per site (e.g. PUNCH), used in its WhatsApp link so chats can be counted per site. */
export function siteCode(domain: string, taken: Set<string>): string {
  const base = domain.replace(/^www\./, '').split('.')[0].replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6) || 'SITE';
  let code = base, n = 2;
  while (taken.has(code)) code = `${base}${n++}`;
  taken.add(code);
  return code;
}

/** A WhatsApp group or channel link, or a Telegram link or @name. */
export function channelLink(typed: string): string {
  try { return destinationUrl(/whatsapp\.com/i.test(typed) ? 'whatsapp_group' : 'telegram', typed); }
  catch { throw new PublishError('Give your WhatsApp group or channel invite link, or your Telegram link or @name.'); }
}

/** Where each site's ad sends people: its own WhatsApp first message with the site's code, or the site tagged in the website link. */
export function siteLink(s: DisplaySettings, domain: string, code: string, businessName: string): string {
  if (s.destination === 'whatsapp') {
    const n = phoneDigits(s.whatsapp_number ?? '');
    if (n.length < 8) throw new PublishError('Give the WhatsApp number people should message, with country code.');
    return `https://wa.me/${n}?text=${encodeURIComponent(`Hi ${businessName}, I saw your ad (ref ${code})`)}`;
  }
  if (s.destination === 'channel') return channelLink(s.channel_url ?? '');
  if (!s.website_url || !/^https:\/\//.test(s.website_url)) throw new PublishError('Give your website address, starting with https://.');
  const u = new URL(s.website_url);
  u.searchParams.set('utm_source', domain); u.searchParams.set('utm_medium', 'display'); u.searchParams.set('utm_campaign', 'craft'); u.searchParams.set('utm_content', code.toLowerCase());
  return u.toString();
}

const fit = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`.slice(0, n));

export async function requestDisplay(db: Db, clientId: string, s: DisplaySettings): Promise<number> {
  const conn = (await connections().list(clientId)).find((c) => c.platform === 'google_ads' && c.status === 'connected' && c.account_id);
  if (!conn) throw new PublishError('Connect Google Ads and choose the ad account first (Connected accounts).');
  if (!s.sites.length) throw new PublishError('Choose at least one website.');
  if (!(s.daily_budget > 0)) throw new PublishError('Set a daily budget.');
  const set = (await media().bannerSets(clientId)).find((x) => x.id === s.banner_set_id);
  if (set?.status !== 'ready') throw new PublishError('Choose a finished set of banners.');
  // Only sites whose own check says Google sells their space.
  for (const d of s.sites) {
    const r = await db.one<{ ok: boolean }>(`SELECT report->'assessment'->'availableRoutes' @> '[{"id":"google_ads_placement"}]'::jsonb AS ok FROM site_reports WHERE client_id = ? AND domain = ? ORDER BY created_at DESC LIMIT 1`, [clientId, d]);
    if (!r?.ok) throw new PublishError(`${d} cannot be bought through Google Ads (check the site first).`);
  }
  const businessName = (await db.one<{ answer: string }>("SELECT answer FROM interview_answers WHERE client_id = ? AND question = 'business_name'", [clientId]))?.answer ?? 'us';
  const taken = new Set<string>();
  const perSite = s.sites.map((domain) => { const code = siteCode(domain, taken); return { domain, code, link: siteLink(s, domain, code, businessName) }; });
  const row = await db.one<{ id: number }>("INSERT INTO web_campaigns (client_id, status, settings) VALUES (?, 'queued', ?::jsonb) RETURNING id", [clientId, JSON.stringify({ ...s, per_site: perSite })]);
  await db.run("INSERT INTO jobs (client_id, campaign_id, stage, requested_by, payload) VALUES (?, NULL, 'publish_display', 'owner', ?::jsonb)", [clientId, JSON.stringify({ web_campaign_id: row!.id })]);
  return Number(row!.id);
}

export async function runDisplay(db: Db, clientId: string, id: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  const wc = await db.one<any>('SELECT * FROM web_campaigns WHERE id = ? AND client_id = ?', [id, clientId]);
  if (!wc || wc.status === 'done') return;
  await db.run("UPDATE web_campaigns SET status = 'working', updated_at = now() WHERE id = ?", [id]);
  const created: Record<string, any> = wc.created ?? {};
  const save = () => db.run('UPDATE web_campaigns SET created = ?::jsonb, updated_at = now() WHERE id = ?', [JSON.stringify(created), id]);
  try {
    const conn = await connections().accessToken(clientId, 'google_ads', `website ads ${id}`);
    if (!conn) throw new PublishError('Google Ads is no longer connected.');
    const token = conn.access_token;
    const cid = conn.account_id;
    const s = wc.settings as DisplaySettings & { per_site: { domain: string; code: string; link: string }[] };
    const set = (await media().bannerSets(clientId)).find((x) => x.id === s.banner_set_id);
    const pics: Record<string, Buffer> = {};
    for (const size of ['google_landscape', 'google_square']) { const f = await media().bannerFile(clientId, s.banner_set_id, size); if (f) pics[size] = f.data; }
    if (!pics.google_landscape || !pics.google_square) throw new PublishError('The banner set has no pictures for Google.');
    const brief = set?.brief_id ? (await db.one<{ output: any }>('SELECT output FROM open_web_work WHERE id = ? AND client_id = ?', [set.brief_id, clientId]))?.output : null;
    const businessName = (await db.one<{ answer: string }>("SELECT answer FROM interview_answers WHERE client_id = ? AND question = 'business_name'", [clientId]))?.answer ?? 'Our business';
    const logoBytes = await media().logo(clientId);
    const logo = logoBytes ? { data: logoBytes } : null;
    const headlines = [...new Set([set!.headline, ...(brief?.copy?.headlines ?? [])].map((h: string) => fit(h, 30)))].slice(0, 5);
    const descriptions = [...new Set([...(brief?.copy?.subheads ?? []), set!.headline].map((d: string) => fit(d, 90)))].slice(0, 5);

    if (!created.geo) {
      const geo = await gaCall(fetchImpl, token, `/customers/${cid}/googleAds:search`, { query: "SELECT geo_target_constant.resource_name FROM geo_target_constant WHERE geo_target_constant.country_code = 'NG' AND geo_target_constant.target_type = 'Country'" });
      created.geo = geo.results?.[0]?.geoTargetConstant?.resourceName;
      if (!created.geo) throw new PublishError('Google Ads did not return Nigeria as a location.');
      await save();
    }
    if (!created.campaign) {
      const rn = (type: string, n: number) => `customers/${cid}/${type}/${n}`;
      const name = `Craft websites — ${s.sites.slice(0, 3).join(', ')}${s.sites.length > 3 ? '…' : ''}`.slice(0, 120);
      const ops: any[] = [
        { campaignBudgetOperation: { create: { resourceName: rn('campaignBudgets', -1), name: `${name} budget ${Date.now()}`, amountMicros: String(Math.round(s.daily_budget * 1e6)), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
        { campaignOperation: { create: { resourceName: rn('campaigns', -2), name, advertisingChannelType: 'DISPLAY', status: 'PAUSED', campaignBudget: rn('campaignBudgets', -1), targetSpend: {},
          startDate: s.start_date, networkSettings: { targetGoogleSearch: false, targetSearchNetwork: false, targetContentNetwork: true, targetPartnerSearchNetwork: false },
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING' } } },
        { campaignCriterionOperation: { create: { campaign: rn('campaigns', -2), location: { geoTargetConstant: created.geo } } } },
        { assetOperation: { create: { resourceName: rn('assets', -3), name: `${name} landscape`, imageAsset: { data: pics.google_landscape.toString('base64') } } } },
        { assetOperation: { create: { resourceName: rn('assets', -4), name: `${name} square`, imageAsset: { data: pics.google_square.toString('base64') } } } },
        ...(logo ? [{ assetOperation: { create: { resourceName: rn('assets', -5), name: `${name} logo`, imageAsset: { data: Buffer.from(logo.data).toString('base64') } } } }] : []),
      ];
      // One ad group per website: it targets only that site, and its ad links with that site's own code.
      s.per_site.forEach((p, i) => {
        const ag = rn('adGroups', -100 - i);
        ops.push(
          { adGroupOperation: { create: { resourceName: ag, name: `${p.domain} (${p.code})`, campaign: rn('campaigns', -2), type: 'DISPLAY_STANDARD', status: 'ENABLED' } } },
          { adGroupCriterionOperation: { create: { adGroup: ag, status: 'ENABLED', placement: { url: p.domain } } } },
          { adGroupAdOperation: { create: { adGroup: ag, status: 'PAUSED', ad: { name: `${p.domain} ad`, finalUrls: [p.link], responsiveDisplayAd: {
            marketingImages: [{ asset: rn('assets', -3) }], squareMarketingImages: [{ asset: rn('assets', -4) }], ...(logo ? { squareLogoImages: [{ asset: rn('assets', -5) }] } : {}),
            headlines: headlines.map((text) => ({ text })), longHeadline: { text: fit(set!.headline, 90) }, descriptions: descriptions.map((text) => ({ text })),
            businessName: fit(businessName, 25), callToActionText: fit(set!.cta, 30),
          } } } } },
        );
      });
      const res = await gaCall(fetchImpl, token, `/customers/${cid}/googleAds:mutate`, { mutateOperations: ops });
      created.campaign = res.mutateOperationResponses?.find((r: any) => r.campaignResult)?.campaignResult?.resourceName ?? true;
      created.ad_groups = (res.mutateOperationResponses ?? []).filter((r: any) => r.adGroupResult).map((r: any) => r.adGroupResult.resourceName);
      created.manage_url = 'https://ads.google.com/aw/campaigns';
      await save();
    }
    await db.run("UPDATE web_campaigns SET status = 'done', error = NULL, updated_at = now() WHERE id = ?", [id]);
    await media().acceptBannerSet(clientId, s.banner_set_id);
  } catch (err) {
    await save();
    await db.run("UPDATE web_campaigns SET status = 'failed', error = ?, updated_at = now() WHERE id = ?", [(err instanceof Error ? err.message : String(err)).slice(0, 800), id]);
    if (!(err instanceof PublishError)) throw err;
  }
}

// ---- Simpler tracking: Google's numbers per site, plus what the owner counted ------------------------------------

export interface SiteWeek { domain: string; code: string; impressions: number; clicks: number; costNgn: number; conversions: number; results: number | null; verdict: 'keep' | 'watch' | 'stop'; why: string }

/** Pulls the last 7 days per site (ad group) and the campaign's invalid-click rate from the connected Google Ads account. */
export async function pullWeek(db: Db, clientId: string, id: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  const wc = await db.one<any>("SELECT settings, created FROM web_campaigns WHERE id = ? AND client_id = ? AND status = 'done'", [id, clientId]);
  if (!wc?.created?.campaign || typeof wc.created.campaign !== 'string') throw new PublishError('This campaign has not been created yet.');
  const conn = await connections().accessToken(clientId, 'google_ads', `website ads results ${id}`);
  if (!conn) throw new PublishError('Google Ads is no longer connected.');
  const token = conn.access_token;
  const campaignId = String(wc.created.campaign).split('/').pop();
  const groups = await gaCall(fetchImpl, token, `/customers/${conn.account_id}/googleAds:search`, {
    query: `SELECT ad_group.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM ad_group WHERE campaign.id = ${Number(campaignId)} AND segments.date DURING LAST_7_DAYS` });
  const camp = await gaCall(fetchImpl, token, `/customers/${conn.account_id}/googleAds:search`, {
    query: `SELECT metrics.invalid_click_rate FROM campaign WHERE campaign.id = ${Number(campaignId)} AND segments.date DURING LAST_7_DAYS` }).catch(() => ({ results: [] }));
  const invalid = Number(camp.results?.[0]?.metrics?.invalidClickRate ?? 0);
  const week = weekStart(new Date());
  for (const p of wc.settings.per_site as { domain: string; code: string }[]) {
    const g = (groups.results ?? []).find((r: any) => String(r.adGroup?.name ?? '').startsWith(`${p.domain} (`))?.metrics ?? {};
    await db.run(`INSERT INTO site_weeks (client_id, web_campaign_id, domain, week_start, impressions, clicks, cost_micro, conversions, invalid_rate) VALUES (?,?,?,?,?,?,?,?,?)
                  ON CONFLICT (web_campaign_id, domain, week_start) DO UPDATE SET impressions = excluded.impressions, clicks = excluded.clicks, cost_micro = excluded.cost_micro,
                    conversions = excluded.conversions, invalid_rate = excluded.invalid_rate, updated_at = now()`,
      [clientId, id, p.domain, week, Number(g.impressions ?? 0), Number(g.clicks ?? 0), Number(g.costMicros ?? 0), Number(g.conversions ?? 0), invalid]);
  }
}

export const weekStart = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };

/** The owner's count for a site this week: chats (or sales) that came through that site's own link. */
export async function recordResults(db: Db, clientId: string, id: number, domain: string, results: number): Promise<void> {
  const week = weekStart(new Date());
  await db.run(`INSERT INTO site_weeks (client_id, web_campaign_id, domain, week_start, results) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM web_campaigns WHERE id = ? AND client_id = ?)
                ON CONFLICT (web_campaign_id, domain, week_start) DO UPDATE SET results = excluded.results, updated_at = now()`,
    [clientId, id, domain, week, Math.max(0, Math.round(results)), id, clientId]);
}

/**
 * A plain verdict per site from Google's numbers and the owner's count: stop paying for sites whose clicks look fake or
 * bring nothing; keep the ones whose cost per chat or sale is within what a customer is worth.
 */
export function judge(w: { impressions: number; clicks: number; costMicro: number; results: number | null; invalidRate: number }, maxCostPerResultNgn: number | null): { verdict: 'keep' | 'watch' | 'stop'; why: string } {
  const ctr = w.impressions ? w.clicks / w.impressions : 0;
  const cost = w.costMicro / 1e6;
  if (w.impressions < 1000) return { verdict: 'watch', why: 'Too few views yet to judge. Give it a few more days.' };
  if (ctr > 0.02) return { verdict: 'stop', why: `${(ctr * 100).toFixed(1)}% of viewers clicked — far above what real banner ads get (about 0.1–0.5%). Likely accidental or fake clicks.` };
  if (w.invalidRate > 0.2) return { verdict: 'watch', why: `Google filtered ${(w.invalidRate * 100).toFixed(0)}% of clicks as not real. You are not charged for them, but watch this site.` };
  if (w.results === null) return { verdict: 'watch', why: 'Count the chats or sales that came with this site\'s code, and enter them to see if it pays.' };
  if (w.results === 0) return w.clicks >= 30 ? { verdict: 'stop', why: `${w.clicks} clicks and no chats or sales. Stop this site.` } : { verdict: 'watch', why: 'No results yet; not enough clicks to be sure.' };
  const per = cost / w.results;
  if (maxCostPerResultNgn && per > maxCostPerResultNgn) return { verdict: 'stop', why: `₦${Math.round(per).toLocaleString('en-NG')} per result is more than a customer is worth to you (₦${Math.round(maxCostPerResultNgn).toLocaleString('en-NG')}).` };
  return { verdict: 'keep', why: `₦${Math.round(per).toLocaleString('en-NG')} per result. Keep this site running.` };
}
