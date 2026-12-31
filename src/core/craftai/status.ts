/** Where Craft's own AI stands: the training record, the expert's answers and the silent judge. For the back office and the command line. */
import type { Q } from '../db.ts';
import { currentJudge, guessScore, MIN_TO_TRUST, type Score } from './judge.ts';

export interface CraftAiStatus {
  record: { ads: number; cleared: number; writer: number; campaigns: number; choices: number; edits: number };
  expert: { forAi: number; forTeam: number };
  judge: { version: string | null; trainedOn: number; madeAt: string | null; test: Score | null; live: Score & { waiting: number }; onCampaigns: number; verdict: string };
}

/** Whether it is worth trusting yet, in plain words. Better than the plain guess on enough ads it never saw, or not. */
export function verdictOf(live: Score, hasJudge: boolean): string {
  if (!hasJudge) return 'No judge yet: it needs more ads with a clear result and permission for training.';
  if (live.ads < MIN_TO_TRUST) return `Too early to say: ${live.ads} of ${MIN_TO_TRUST} guesses checked.`;
  return live.right > live.plainRight && live.miss! < live.plainMiss! ? 'It beats the plain guess. Worth testing on real choices.' : 'It does not beat the plain guess yet. Keep it silent.';
}

export async function craftAiStatus(core: Q, learningDb: Q): Promise<CraftAiStatus> {
  const [ads, choices, shadow, expert, model, live] = await Promise.all([
    learningDb.one<any>("SELECT COUNT(*)::int AS ads, (SELECT COUNT(*)::int FROM training_examples) AS cleared, (SELECT COUNT(*)::int FROM training_examples WHERE may_train_writer) AS writer FROM library_ads WHERE performance IS NOT NULL"),
    core.one<any>('SELECT COUNT(*)::int AS choices, COUNT(DISTINCT campaign_id)::int AS campaigns, COUNT(owner_edit)::int AS edits FROM campaign_choices'),
    core.one<any>('SELECT COUNT(*)::int AS n FROM judge_shadow'),
    learningDb.one<any>("SELECT COUNT(*) FILTER (WHERE audience = 'ai')::int AS ai, COUNT(*) FILTER (WHERE audience = 'team')::int AS team FROM expert_answers"),
    currentJudge(learningDb), guessScore(learningDb),
  ]);
  return {
    record: { ads: ads.ads, cleared: ads.cleared, writer: ads.writer, campaigns: choices.campaigns, choices: choices.choices, edits: choices.edits },
    expert: { forAi: expert.ai, forTeam: expert.team },
    judge: {
      version: model ? String(model.id) : null, trainedOn: model?.trained_on ?? 0, madeAt: model ? new Date((model as any).created_at).toISOString().slice(0, 10) : null,
      test: model?.test ?? null, live, onCampaigns: shadow.n, verdict: verdictOf(live, Boolean(model)),
    },
  };
}
