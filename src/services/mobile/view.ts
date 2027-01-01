/**
 * The shapes the mobile app reads. Kept apart from the tools' own outputs so the app's contract (API v1) stays
 * stable when the tools change: add fields freely, but never rename or remove one an app version relies on.
 */
import { shownStage } from '../../core/pipeline/step.ts';
import { answerLabel, multiValues, questionsFor, type Question } from '../../core/interview.ts';

export function questionView(q: Question, profile: Record<string, unknown>) {
  const stored = profile[q.key];
  return {
    key: q.key, ask: q.ask, hint: q.hint ?? null, kind: q.kind, required: q.required,
    choices: q.choices ?? [],
    answered: q.key in profile,
    value: stored === undefined ? null : q.kind === 'multi_choice' ? multiValues(stored) : String(stored),
    label: stored === undefined ? null : answerLabel(q, stored),
  };
}

export const interviewQuestions = (profile: Record<string, unknown>) =>
  questionsFor(profile.business_type as string | undefined).map((q) => questionView(q, profile));

const STEP_LABEL: Record<string, string> = {
  offers: 'Writing your offers', offer_approval: 'Choose an offer', angles: 'Writing your angles', angle_approval: 'Keep three angles',
  hooks: 'Writing your hooks', critic: 'Scoring your hooks', selection: 'Star your favourite hooks', copy_and_briefs: 'Writing your ads',
  tracking_plan: 'Writing your tracking plan', complete: 'Your package is ready',
};

/** What the owner must do now: 'wait' (Craft is working), 'act' (choose something), 'retry' (a step failed) or 'done'. */
export function campaignView(c: any, job: { stage: string; status: string; owner_message: string | null } | undefined) {
  const stage = shownStage(c.stage, job);
  const waiting = ['offers', 'angles', 'hooks', 'critic', 'copy_and_briefs', 'tracking_plan'].includes(stage);
  const failed = job?.status === 'failed';
  const busy = job && (job.status === 'queued' || job.status === 'running');
  const best = new Set<string>(c.best_hook_ids ?? []);
  return {
    campaign_id: c.campaign_id,
    goal: c.goal ?? null,
    created_at: c.created_at,
    stage,
    step_label: STEP_LABEL[stage] ?? stage,
    next_step: stage === c.stage ? c.next_step : 'Star the hooks you like, then press "Write my ads".',
    owner_action: c.stage === 'complete' ? 'done' : failed && !busy ? 'retry' : waiting || busy ? 'wait' : 'act',
    job: job ? { stage: job.stage, status: job.status, message: job.owner_message } : null,
    offers: (c.offers ?? []).map((o: any) => ({
      id: o.id, title: o.title, what_customer_gets: o.what_customer_gets, price_ngn: o.price_ngn, extra_cost_ngn: o.extra_cost_ngn,
      rationale: o.rationale ?? null, approved: !!o.approved,
      margin_ngn: o.numbers?.margin_ngn ?? null, max_cost_per_customer_ngn: o.numbers?.max_cost_per_customer_ngn ?? null,
      target_cost_per_customer_ngn: o.numbers?.target_cost_per_customer_ngn ?? null, warning: o.numbers?.warning ?? null,
    })),
    angles: (c.angles ?? []).map((a: any) => ({
      id: a.id, title: a.title, description: a.description, who_it_is_for: a.who_it_is_for, objection_answered: a.objection_answered, approved: !!a.approved,
    })),
    hooks: (c.hooks ?? []).filter((h: any) => best.has(h.id))
      .sort((a: any, b: any) => (b.critic_score ?? 0) - (a.critic_score ?? 0))
      .map((h: any) => ({ id: h.id, text: h.text, language_style: h.language_style, platform: h.platform, score: h.critic_score, reason: h.critic_reason ?? null, selected: !!h.selected })),
  };
}

const human = (k: string) => k.replace(/_ngn$/, ' (₦)').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const SKIP = new Set(['id', 'approved', 'selected', 'discarded', 'pattern_id', 'angle_id', 'numbers', 'critic_detail']);

/** Flattens the finished package into titled sections of label/text items, each one copyable as it stands. */
export function packageSections(pkg: any) {
  type Item = { label: string; text: string };
  const items = (o: unknown, prefix = ''): Item[] => {
    if (o === null || o === undefined) return [];
    if (typeof o !== 'object') return [{ label: prefix || 'Text', text: String(o) }];
    if (Array.isArray(o)) {
      if (o.every((v) => typeof v !== 'object')) return o.length ? [{ label: prefix || 'List', text: o.map(String).join('\n') }] : [];
      return o.flatMap((v, i) => items(v, `${prefix ? `${prefix} ` : ''}${i + 1}`));
    }
    return Object.entries(o as Record<string, unknown>).filter(([k, v]) => !SKIP.has(k) && v !== null && v !== '')
      .flatMap(([k, v]) => items(v, prefix ? `${prefix} · ${human(k)}` : human(k)));
  };
  const sections = [
    { title: 'Offer', items: items(pkg.offer) },
    { title: 'Angles', items: (pkg.angles ?? []).flatMap((a: any, i: number) => items({ title: a.title, description: a.description, who_it_is_for: a.who_it_is_for }, `Angle ${i + 1}`)) },
    { title: 'Your starred hooks', items: (pkg.hooks ?? []).map((h: any, i: number) => ({ label: `Hook ${i + 1} · ${h.platform}`, text: h.text })) },
    { title: 'Ads and briefs', items: items(pkg.copy_and_briefs) },
    { title: 'Tracking plan', items: items(pkg.tracking_plan) },
  ];
  return { campaign_id: pkg.campaign_id, goal: pkg.goal ?? null, sections: sections.filter((s) => s.items.length) };
}
