/**
 * Core's side of the creative studio and banners. The work happens in the media service; core sends with each request
 * what media needs from a campaign or a brief (media never reads core's tables).
 */
import type { Q } from './db.ts';
import type { BannerContext, CreativeContext } from '../services/media/api.ts';

export class StudioError extends Error {}

const PROFILE_KEYS = ['business_name', 'business_type', 'what_they_sell', 'target_customer', 'location'];

/** The ad a picture or video is for, and the few facts about the business the art direction uses. */
export async function creativeContext(q: Q, clientId: string, campaignId: string, hookId: string, platform: string): Promise<CreativeContext> {
  const c = await q.one<{ copy_and_briefs: any }>('SELECT copy_and_briefs FROM campaigns WHERE id = ? AND client_id = ?', [campaignId, clientId]);
  const ad = c?.copy_and_briefs?.ads?.find((a: any) => a.hook_id === hookId && a.platform === platform);
  if (!ad) throw new StudioError('That ad is not in this campaign yet.');
  const profile = Object.fromEntries((await q.all<{ question: string; answer: string }>('SELECT question, answer FROM interview_answers WHERE client_id = ?', [clientId]))
    .filter((r) => PROFILE_KEYS.includes(r.question)).map((r) => [r.question, r.answer]));
  return { ad, profile };
}

/** The creative brief a banner set is made for, if one was chosen. */
export async function bannerContext(q: Q, clientId: string, briefId: number | null): Promise<BannerContext> {
  if (!briefId) return {};
  const b = await q.one<{ output: any }>('SELECT output FROM open_web_work WHERE id = ? AND client_id = ?', [briefId, clientId]);
  if (!b) throw new StudioError('That brief is not yours.');
  return { brief: { headlines: b.output?.copy?.headlines ?? [], designDirection: b.output?.designDirection ?? [] } };
}
