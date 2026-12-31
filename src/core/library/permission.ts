/**
 * What Craft may do with each ad it holds. Learning happens only with permission: "patterns" lets the AI break the ad
 * down into general structures; "training" also lets it be used for a model of Craft's own. "pending" (nobody has said
 * yet) and "refused" ads are stored but never learned from, and withdrawing permission takes the ad's evidence out of
 * the pattern memory. An ad from a connected account follows the account's answer unless it was given its own.
 */
import type { Db } from '../db.ts';
import { forgetInJudge } from '../craftai/judge.ts';
import { forgetAd, learnFromAd } from './learn.ts';

export const PERMISSIONS = ['pending', 'patterns', 'training', 'refused'] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PERMISSION_LABEL: Record<Permission, string> = {
  pending: 'Not asked yet', patterns: 'Learn patterns', training: 'Patterns and training', refused: 'Refused',
};
export const mayLearn = (p: string): boolean => p === 'patterns' || p === 'training';

export interface PermissionRecord { permission: Permission; note: string | null; by: string }

/** Allowed ads that were already broken down count again; the others are taken out of the memory, and of Craft's own judge. */
async function apply(db: Db, adIds: string[], permission: Permission) {
  if (permission !== 'training') await forgetInJudge(db, adIds);
  for (const id of adIds) await db.tx(async (q) => { await (mayLearn(permission) ? learnFromAd(q, id) : forgetAd(q, id)); });
}

/** Records the answer for one ad. It then stands on its own: a later answer for the whole account does not change it. */
export async function setAdPermission(db: Db, adId: string, r: PermissionRecord): Promise<boolean> {
  const n = await db.run('UPDATE library_ads SET permission = ?, permission_note = ?, permission_by = ?, permission_at = now(), permission_own = true WHERE id = ?', [r.permission, r.note, r.by, adId]);
  if (n) await apply(db, [adId], r.permission);
  return n > 0;
}

/** Records the answer for a connected account: its ads follow it now, and so do ads that arrive later. */
export async function setAccountPermission(db: Db, accountId: string, r: PermissionRecord): Promise<number> {
  const ads = await db.tx(async (q) => {
    await q.run('UPDATE meta_ad_accounts SET permission = ?, permission_note = ?, permission_by = ?, permission_at = now() WHERE id = ?', [r.permission, r.note, r.by, accountId]);
    return q.all<{ id: string }>(`UPDATE library_ads SET permission = ?, permission_note = ?, permission_by = ?, permission_at = now()
                                  WHERE account_id = ? AND NOT permission_own RETURNING id`, [r.permission, r.note, r.by, accountId]);
  });
  await apply(db, ads.map((a) => a.id), r.permission);
  return ads.length;
}
