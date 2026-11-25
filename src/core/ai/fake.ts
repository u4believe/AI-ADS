/**
 * A stand-in model that answers every pipeline task with valid, obviously fake output.
 * For tests, and for clicking through the app locally without an API key (AIADS_FAKE_AI=1). Never in production.
 */
import { createHash } from 'node:crypto';
import type { Provider, ProviderRequest } from './gateway.ts';

export const offers = (n = 3) => Array.from({ length: n }, (_, i) => ({
  title: `Offer ${i + 1}`, what_customer_gets: `What the customer gets with offer ${i + 1}`, price_ngn: 35000, extra_cost_ngn: 1000 * i, rationale: `Why offer ${i + 1} suits this business`,
}));
export const angles = (n = 5) => Array.from({ length: n }, (_, i) => ({
  title: `Angle ${i + 1}`, description: `The idea behind angle ${i + 1}`, who_it_is_for: 'Office workers in Lagos', who_it_repels: 'Bargain hunters', objection_answered: 'Is leather worth it?',
}));

/** Distinct, short, unrelated hooks: made-up words share almost no trigrams. */
export function fakeHook(seed: number): string {
  const word = (j: number) => [...createHash('sha256').update(`${seed}:${j}`).digest()].slice(0, 6).map((b) => String.fromCharCode(97 + (b % 26))).join('');
  return `${word(1)} ${word(2)} ${word(3)} ${word(4)} ${word(5)}?`;
}

const ids = (text: string, prefix: string, sectionTitle: string) => {
  const start = text.indexOf(`## ${sectionTitle}`);
  if (start < 0) return [];
  const rest = text.slice(start + 3);
  const end = rest.indexOf('\n## ');
  const body = end < 0 ? rest : rest.slice(0, end);
  return [...new Set([...body.matchAll(new RegExp(`"(?:id|hook_id)": "(${prefix}_[a-z0-9]+)"`, 'g'))].map((m) => m[1]))];
};

/** A model stand-in that answers every pipeline task with schema-valid output. Records what it was asked. */
export function fakeProvider(opts: { inScope?: boolean; fail?: () => unknown } = {}): Provider & { calls: ProviderRequest[] } {
  let hookSeed = 0;
  const calls: ProviderRequest[] = [];
  return {
    name: 'fake',
    calls,
    async complete(req) {
      calls.push(req);
      if (opts.fail) throw opts.fail();
      let output: unknown;
      switch (req.task) {
        case 'scope_guard':
          output = { in_scope: opts.inScope ?? !/assignment|homework|essay/i.test(req.user), reason: 'checked' };
          break;
        case 'offers':
          output = { offers: offers().map((o) => ({ ...o, pattern_id: undefined })) };
          break;
        case 'angles':
          output = { angles: angles() };
          break;
        case 'hooks': {
          const angleIds = ids(req.user, 'ang', 'APPROVED ANGLES');
          const n = Number(/exactly (\d+)/.exec(req.user)![1]);
          output = { hooks: Array.from({ length: n }, (_, i) => ({ text: fakeHook(++hookSeed), angle_id: angleIds[i % angleIds.length], language_style: i % 2 ? 'pidgin' : 'english', hook_type: 'question', platform: 'instagram', pattern_id: null })) };
          break;
        }
        case 'critic':
          output = { scores: ids(req.user, 'hk', 'HOOKS').map((hook_id, i) => ({ hook_id, score: (i * 37) % 11, cliche: 5, distinctness: 5, language_style: 5, three_second_fit: 5, reason: 'Clear and specific.' })) };
          break;
        case 'copy':
          output = {
            ads: ids(req.user, 'hk', 'STARRED HOOKS').flatMap((hook_id) => ['facebook', 'instagram', 'tiktok', 'youtube'].map((platform) => ({
              hook_id, platform, primary_text: 'Handmade leather totes, delivered in Lagos in 2 days. Send us a WhatsApp message.', headline: 'Built for the office',
              call_to_action: 'Send WhatsApp message', video_script: [{ time: '0-3s', spoken: 'The hook', on_screen: 'Bag on a desk' }], shot_list: ['Close-up of the stitching'],
            }))),
          };
          break;
        case 'tracking_plan':
          output = { converts_where: 'whatsapp', conversion: 'A WhatsApp conversation started', objective: 'Engagement — Messaging apps (WhatsApp)', steps: ['Use click-to-WhatsApp ads'], link_tags: null, record_sales: 'Label each chat by ad', how_to_read_results: 'Wait 5 days' };
          break;
        default:
          output = {};
      }
      return { provider: 'fake', model: req.model, output, usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 } };
    },
  };
}
