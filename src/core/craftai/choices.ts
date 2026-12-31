/**
 * The training record for owners' campaigns: what was offered, what the owner chose or changed, and which model wrote it.
 * Saved in the same transaction as the choice itself, beside the campaign, and deleted with it. Not used for training:
 * may_train is false until owners can agree to it.
 */
import type { Q } from '../db.ts';

const TASK = { offer: 'offers', angle: 'angles', hook: 'hooks' } as const;

export async function recordChoice(q: Q, c: {
  campaignId: string; clientId: string; stage: keyof typeof TASK; options: unknown[]; chosenIds: string[]; ownerEdit?: Record<string, unknown> | null;
}): Promise<void> {
  const by = await q.one<{ model: string | null }>("SELECT model FROM ai_requests WHERE campaign_id = ? AND client_id = ? AND task = ? AND status = 'ok' ORDER BY created_at DESC LIMIT 1", [c.campaignId, c.clientId, TASK[c.stage]]);
  const type = await q.one<{ answer: string }>("SELECT answer FROM interview_answers WHERE client_id = ? AND question = 'business_type'", [c.clientId]);
  // Choosing again updates the choice but keeps the options as they were first written.
  await q.run(
    `INSERT INTO campaign_choices (campaign_id, client_id, stage, business_type, options, chosen_ids, owner_edit, written_by) VALUES (?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?)
     ON CONFLICT (campaign_id, stage) DO UPDATE SET chosen_ids = excluded.chosen_ids, owner_edit = COALESCE(excluded.owner_edit, campaign_choices.owner_edit), updated_at = now()`,
    [c.campaignId, c.clientId, c.stage, type?.answer ?? null, JSON.stringify(c.options), JSON.stringify(c.chosenIds),
      c.ownerEdit && Object.keys(c.ownerEdit).length ? JSON.stringify(c.ownerEdit) : null, by?.model ?? null]);
}
