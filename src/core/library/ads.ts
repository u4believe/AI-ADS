/**
 * The ad library: real ads from Meta, TikTok and Google/YouTube. Nigerian ads are saved by hand from a library
 * link; reference ads come from the official importers. Saved ads feed three things: the AI breakdown (what the
 * hook, offer and angle are), the pattern library the offer and hook writers use, and the near-copy check that
 * stops Craft writing a competitor's words.
 */
import { randomUUID } from 'node:crypto';
import type { Q } from '../db.ts';
import { relearnOutcome } from './learn.ts';
import { learningStore } from './store.ts';

export type LibrarySource = 'manual' | 'meta_api' | 'tiktok_api' | 'google_bq' | 'meta_account';
export type Platform = 'facebook' | 'instagram' | 'meta' | 'tiktok' | 'youtube' | 'google' | 'other';

export class LibraryError extends Error {}

/** What a pasted link says: which platform and which ad. */
export function parseAdLink(raw: string): { platform: Platform; externalId: string | null; url: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new LibraryError('That is not a link. Copy the ad’s address from the ad library and paste it here.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new LibraryError('Paste a web link (https://…).');
  const host = u.hostname.replace(/^www\.|^m\.|^web\./, '');
  const url = u.toString();
  if (host === 'facebook.com' && u.pathname.startsWith('/ads/library')) return { platform: 'meta', externalId: u.searchParams.get('id'), url };
  if (host === 'facebook.com' || host === 'fb.com') return { platform: 'facebook', externalId: null, url };
  if (host === 'instagram.com') return { platform: 'instagram', externalId: /\/(?:p|reel)\/([\w-]+)/.exec(u.pathname)?.[1] ?? null, url };
  if (host === 'library.tiktok.com') return { platform: 'tiktok', externalId: u.searchParams.get('ad_id') ?? /\/(\d{6,})/.exec(u.pathname)?.[1] ?? null, url };
  if (host === 'ads.tiktok.com') return { platform: 'tiktok', externalId: /topads\/(\d{6,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id'), url };
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return { platform: 'tiktok', externalId: /\/video\/(\d+)/.exec(u.pathname)?.[1] ?? null, url };
  if (host === 'adstransparency.google.com') return { platform: 'google', externalId: /creative\/(CR\w+)/.exec(u.pathname)?.[1] ?? null, url };
  if (host === 'youtube.com' || host === 'youtu.be') return { platform: 'youtube', externalId: u.searchParams.get('v') ?? (host === 'youtu.be' ? u.pathname.slice(1) : /\/shorts\/([\w-]+)/.exec(u.pathname)?.[1] ?? null), url };
  return { platform: 'other', externalId: null, url };
}

export interface LibraryAdInput {
  source: LibrarySource;
  platform: Platform;
  externalId?: string | null;
  url?: string | null;
  market: string;
  advertiser?: string | null;
  advertiserLocation?: string | null;
  businessType?: string | null;
  format?: string | null;
  adText?: string | null;
  headline?: string | null;
  callToAction?: string | null;
  startedOn?: string | null;
  lastSeenRunning?: string | null;
  stoppedOn?: string | null;
  reach?: string | null;
  media?: string[];
  topic?: string | null;
  notes?: string | null;
  raw?: Record<string, unknown>;
  addedBy?: string | null;
  screenshot?: { data: Buffer; type: string } | null;
  /** The connected account it came from: the ad starts with that account's permission. */
  accountId?: string | null;
}

const MAX_SCREENSHOT = 5 * 1024 * 1024;
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Saves an ad, or updates it when the same ad (same source, platform and library id) is already saved.
 * An update never blanks what a person typed: empty fields in the new input keep the old value.
 * A new ad anyone can see in a public library may be studied for its patterns; one from a connected account may not until
 * its permission is recorded (permission.ts).
 */
export async function saveLibraryAd(q: Q, a: LibraryAdInput): Promise<{ id: string; created: boolean }> {
  if (a.screenshot && a.screenshot.data.length > MAX_SCREENSHOT) throw new LibraryError('The screenshot is over 5 MB. Take a smaller one, or crop it.');
  if (a.screenshot && !/^image\/(png|jpeg|webp|gif)$/.test(a.screenshot.type)) throw new LibraryError('The screenshot must be a PNG, JPEG, WebP or GIF picture.');
  const existing = a.externalId
    ? await q.one<{ id: string; blob_key: string | null }>('SELECT id, blob_key FROM library_ads WHERE source = ? AND platform = ? AND external_id = ?', [a.source, a.platform, a.externalId])
    : a.url ? await q.one<{ id: string; blob_key: string | null }>('SELECT id, blob_key FROM library_ads WHERE source = ? AND url = ?', [a.source, a.url]) : undefined;
  const v = (x: string | null | undefined) => (x && x.trim() ? x.trim() : null);
  const fields = {
    url: v(a.url), market: a.market, advertiser: v(a.advertiser), advertiser_location: v(a.advertiserLocation), business_type: v(a.businessType),
    format: v(a.format), ad_text: v(a.adText), headline: v(a.headline), call_to_action: v(a.callToAction), started_on: v(a.startedOn),
    last_seen_running: v(a.lastSeenRunning), stopped_on: v(a.stoppedOn), reach: v(a.reach), topic: v(a.topic), notes: v(a.notes),
  };
  const pic = a.screenshot ? await learningStore.saveBytes(a.source, a.screenshot.type, a.screenshot.data) : null;
  if (existing) {
    const sets = Object.entries(fields).map(([k]) => `${k} = COALESCE(?, ${k})`);
    await q.run(
      `UPDATE library_ads SET ${sets.join(', ')}, media = CASE WHEN ?::jsonb = '[]'::jsonb THEN media ELSE ?::jsonb END,
         raw = raw || ?::jsonb, screenshot = CASE WHEN ? THEN ?::bytea ELSE screenshot END, blob_key = CASE WHEN ? THEN ?::text ELSE blob_key END,
         screenshot_type = COALESCE(?, screenshot_type), account_id = COALESCE(?, account_id),
         -- a changed text needs a fresh breakdown
         analysis = CASE WHEN ?::text IS NOT NULL AND ?::text IS DISTINCT FROM ad_text THEN NULL ELSE analysis END,
         -- and a fresh check for clients' details (client-details.ts)
         words_checked = words_checked AND COALESCE(?::text, ad_text) IS NOT DISTINCT FROM ad_text AND COALESCE(?::text, headline) IS NOT DISTINCT FROM headline,
         updated_at = now() WHERE id = ?`,
      [...Object.values(fields), a.media ?? [], a.media ?? [], a.raw ?? {}, pic !== null, pic?.data ?? null, pic !== null, pic?.blob_key ?? null, a.screenshot?.type ?? null, a.accountId ?? null, fields.ad_text, fields.ad_text, fields.ad_text, fields.headline, existing.id]);
    if (pic && existing.blob_key) await learningStore.deleteBytes([existing.blob_key]); // replaced by the new picture
    // New dates can change the ad's outcome, and with it the strength of every pattern it supports.
    await relearnOutcome(q, existing.id);
    return { id: existing.id, created: false };
  }
  const id = `lib_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const given = a.source === 'meta_account'
    ? await q.one<{ permission: string; note: string | null; by: string | null; at: Date | null }>('SELECT permission, permission_note AS note, permission_by AS by, permission_at AS at FROM meta_ad_accounts WHERE id = ?', [a.accountId ?? null])
      ?? { permission: 'pending', note: null, by: null, at: null }
    : { permission: 'patterns', note: 'Shown publicly in an ad library', by: 'default', at: new Date() };
  await q.run(
    `INSERT INTO library_ads (id, source, platform, external_id, ${Object.keys(fields).join(', ')}, media, raw, screenshot, blob_key, screenshot_type, added_by,
       account_id, permission, permission_note, permission_by, permission_at)
     VALUES (?,?,?,?, ${Object.keys(fields).map(() => '?').join(', ')}, ?::jsonb, ?::jsonb, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, a.source, a.platform, a.externalId ?? null, ...Object.values(fields), a.media ?? [], a.raw ?? {}, pic?.data ?? null, pic?.blob_key ?? null, a.screenshot?.type ?? null, a.addedBy ?? null,
      a.accountId ?? null, given.permission, given.note, given.by, given.at]);
  return { id, created: true };
}

/** Someone checked: the ad is still running today. How long an ad keeps running is the best public sign it pays. */
export async function markStillRunning(q: Q, id: string, running: boolean): Promise<void> {
  await q.run(running
    ? 'UPDATE library_ads SET last_seen_running = ?, stopped_on = NULL, updated_at = now() WHERE id = ?'
    : 'UPDATE library_ads SET stopped_on = COALESCE(stopped_on, ?), updated_at = now() WHERE id = ?', [today(), id]);
  await relearnOutcome(q, id);
}

/** Days from first run to the last day it was seen running (or stopped). Null if the start date is unknown. */
export function daysRunning(ad: { started_on: string | null; last_seen_running: string | null; stopped_on: string | null }): number | null {
  if (!ad.started_on) return null;
  const end = ad.stopped_on ?? ad.last_seen_running;
  if (!end) return null;
  return Math.max(0, Math.round((Date.parse(end) - Date.parse(ad.started_on)) / 86_400_000));
}

/** Long-running ads are more likely to be paying for themselves: the common rule of thumb, not proof. See learn.ts. */
export { WINNER_DAYS as LONG_RUNNING_DAYS } from './learn.ts';
