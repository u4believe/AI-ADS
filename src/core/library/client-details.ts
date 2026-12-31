/**
 * Keeps clients' identifying details out of what Craft learns. Ads from connected accounts belong to real clients, so
 * their words are cleaned before the AI or Craft's own models see them: links, emails, phone numbers and handles are
 * found by shape; business, brand and people's names come from a list kept in the learning store (never in this code).
 *
 * Names cannot all be found by shape, so a person checks each new wording once. Until then the ad is not learned from.
 */
import { createHash } from 'node:crypto';
import type { Db, Q } from '../db.ts';
import { forgetAd } from './learn.ts';

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const LINK = /(?:https?:\/\/|[Ww][Ww][Ww]\.|wa\.me\/)\S+|\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|net|org|ng|store|online|shop|co|io|africa|info|biz|link|me)\b(?:\/\S*)?/g;
const HANDLE = /(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]*[\p{L}\p{N}_]/gu;
const PHONE = /(?<![\d,.])(?:\+\d|0[789]|234)(?:[\s().-]?\d){8,12}(?!\d|,\d)/g;
const PERSON = /(?<!\p{L})(?:Amb|Ambassador|Dr|Mr|Mrs|Ms|Pastor|Prof|Barr|Engr|Chief|Coach|Nurse|Alhaji|Alhaja)\.?\s+\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?/gu;

/** The words with every identifying detail replaced by a neutral placeholder. */
export function cleanWords(text: string | null, names: string[]): string | null {
  if (!text) return text;
  const sorted = [...names].sort((a, b) => b.length - a.length);
  const squashed = sorted.map(squash).filter((n) => n.length >= 3);
  let out = text.replace(EMAIL, '[email]').replace(LINK, '[website]').replace(HANDLE, '[handle]').replace(PHONE, '[phone]')
    .replace(/#[\p{L}\p{N}_]+/gu, (tag) => (squashed.some((n) => squash(tag).includes(n)) ? '[name]' : tag));
  for (const name of sorted) {
    // "She Pearl" also finds "ShePearl" and "SHE-PEARL".
    const parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(escape);
    if (parts.length) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('[^\\p{L}\\p{N}]*')}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  }
  return out.replace(PERSON, '[person]').replace(/\[name\](?:[\s–-]*\[name\])+/g, '[name]');
}

export const wordsKey = (ad: { ad_text: string | null; headline: string | null }) =>
  createHash('sha256').update(`${ad.headline ?? ''}\n${ad.ad_text ?? ''}`).digest('hex').slice(0, 24);

const namesIn = async (q: Q) => (await q.all<{ name: string }>('SELECT name FROM client_details ORDER BY name')).map((r) => r.name);

interface Words { id: string; ad_text: string | null; headline: string | null; clean_text: string | null; clean_headline: string | null; words_checked: boolean; analysed: boolean }

/** Brings the cleaned words of connected ads up to date with the ads and the list of names. Run before anything is learned. */
export async function cleanAds(db: Db, onlyId?: string): Promise<void> {
  const names = await namesIn(db);
  const checked = new Set((await db.all<{ words_key: string }>('SELECT words_key FROM checked_wordings')).map((r) => r.words_key));
  const ads = await db.all<Words>(
    `SELECT id, ad_text, headline, clean_text, clean_headline, words_checked, analysis IS NOT NULL AS analysed FROM library_ads
     WHERE source = 'meta_account' AND (?::text IS NULL OR id = ?)`, [onlyId ?? null, onlyId ?? null]);
  for (const a of ads) {
    const text = cleanWords(a.ad_text, names);
    const headline = cleanWords(a.headline, names);
    const ok = checked.has(wordsKey(a));
    const changed = text !== a.clean_text || headline !== a.clean_headline;
    if (!changed && ok === a.words_checked) continue;
    await db.tx(async (q) => {
      // What was learned from words that turn out to hold a client's details is taken out, and learned again from the clean ones.
      if (a.analysed && (changed || !ok)) {
        await forgetAd(q, a.id);
        await q.run('UPDATE library_ads SET analysis = NULL WHERE id = ?', [a.id]);
      }
      await q.run('UPDATE library_ads SET clean_text = ?, clean_headline = ?, words_checked = ? WHERE id = ?', [text, headline, ok, a.id]);
    });
  }
}

export interface Unchecked { key: string; ads: number; campaign: string | null; headline: string | null; text: string | null }

/** Wordings nobody has checked yet, as the AI would see them, each once however many ads repeat it. */
export async function uncheckedWordings(q: Q): Promise<Unchecked[]> {
  const names = await namesIn(q);
  const checked = new Set((await q.all<{ words_key: string }>('SELECT words_key FROM checked_wordings')).map((r) => r.words_key));
  const out = new Map<string, Unchecked>();
  for (const a of await q.all<{ ad_text: string | null; headline: string | null; campaign: string | null }>(
    `SELECT ad_text, headline, raw->>'campaign' AS campaign FROM library_ads
     WHERE source = 'meta_account' AND permission <> 'refused' AND COALESCE(ad_text, headline, '') <> '' ORDER BY created_at DESC, id`)) {
    const key = wordsKey(a);
    if (checked.has(key)) continue;
    const seen = out.get(key);
    if (seen) seen.ads++;
    else out.set(key, { key, ads: 1, campaign: a.campaign, headline: cleanWords(a.headline, names), text: cleanWords(a.ad_text, names) });
  }
  return [...out.values()];
}

/** Adds names to remove everywhere, then cleans every ad again. Names under 3 letters would remove ordinary words. */
export async function addClientDetails(db: Db, names: string[], by: string): Promise<string[]> {
  const added = [...new Set(names.map((n) => n.replace(/\s+/g, ' ').trim().slice(0, 120)).filter((n) => squash(n).length >= 3))];
  for (const n of added) await db.run('INSERT INTO client_details (name, added_by) VALUES (?, ?) ON CONFLICT (name) DO NOTHING', [n, by]);
  await cleanAds(db);
  return added;
}
export async function removeClientDetail(db: Db, name: string): Promise<void> {
  await db.run('DELETE FROM client_details WHERE name = ?', [name]);
  await cleanAds(db);
}

/** Someone read these words and found no client details left in them. */
export async function markChecked(db: Db, keys: string[], by: string): Promise<void> {
  for (const k of keys) await db.run('INSERT INTO checked_wordings (words_key, checked_by) VALUES (?, ?) ON CONFLICT (words_key) DO NOTHING', [k, by]);
  await cleanAds(db);
}
