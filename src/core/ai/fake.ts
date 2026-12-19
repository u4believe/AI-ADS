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
export function fakeProvider(opts: {
  inScope?: boolean;
  fail?: () => unknown;
  /** Which model ids it answers for; all of them by default. */
  serves?: (model: string) => boolean;
  /** Answer this request with output that fails the schema. */
  badOutput?: (req: ProviderRequest) => boolean;
  /** Answer with this output instead, when it returns something. */
  output?: (req: ProviderRequest) => unknown;
  name?: string;
} = {}): Provider & { calls: ProviderRequest[] } {
  let hookSeed = 0;
  const calls: ProviderRequest[] = [];
  return {
    name: opts.name ?? 'fake',
    calls,
    serves: opts.serves ?? (() => true),
    async complete(req) {
      calls.push(req);
      if (opts.fail) throw opts.fail();
      const custom = opts.output?.(req);
      if (custom !== undefined) return { provider: 'fake', model: req.model, output: custom, usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 } };
      if (opts.badOutput?.(req)) return { provider: 'fake', model: req.model, output: { nonsense: true }, usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 } };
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
        case 'ad_breakdown': {
          const hook = /## AD TEXT\n(?:Headline: [^\n]*\n)?([^\n]+)/.exec(req.user)?.[1]?.slice(0, 120) ?? 'Stand-in hook';
          output = {
            hook, hook_type: 'question', language_style: /\b(abeg|wey|dey|na|don|una|oya)\b/i.test(req.user) ? 'pidgin' : 'english',
            offer: null, offer_type: 'none', angle: 'Stand-in angle', proof: null, call_to_action: 'Send message', conversion_route: 'whatsapp',
            structure: ['Opens on a question', 'Shows the product', 'Asks for a message'], why_it_might_work: 'Stand-in reasoning.', weaknesses: 'Stand-in weaknesses.',
            business_type_guess: 'gadgets_electronics',
            patterns: {
              hook: { name: 'Question that names the frustration', summary: 'Opens on a question about a daily frustration.', template: 'Still [frustration]? [Product] [benefit].', why_it_works: 'Stand-in.' },
              offer: /\b(free|off|discount|pay on delivery)\b/i.test(req.user) ? { name: 'Risk removed at checkout', summary: 'Removes the payment risk.', template: '[Product], pay when it arrives.', why_it_works: 'Stand-in.' } : null,
              angle: { name: 'Proof of originality', summary: 'Answers "is it original?".', template: 'Original [product] with [proof of originality].', why_it_works: 'Stand-in.' },
            },
          };
          break;
        }
        case 'copy': {
          // Only the platforms the request names (the owner's choice), each with its own fields.
          const platforms = (() => {
            const m = /PLATFORMS TO WRITE FOR[^\n]*\n(\[[^\]]*\])/.exec(req.user);
            try { return m ? (JSON.parse(m[1]) as string[]) : ['facebook', 'instagram', 'tiktok', 'youtube']; } catch { return ['facebook', 'instagram', 'tiktok', 'youtube']; }
          })();
          output = {
            ads: ids(req.user, 'hk', 'STARRED HOOKS').flatMap((hook_id) => platforms.map((platform) => ({
              hook_id, platform,
              primary_text: platform === 'tiktok' ? 'Handmade leather totes, delivered in Lagos in 2 days. Tap to message us.' : 'Handmade leather totes, delivered in Lagos in 2 days. Send us a WhatsApp message.',
              headline: 'Built for the office', call_to_action: 'Send WhatsApp message',
              video_script: [{ time: '0-3s', spoken: 'The hook', on_screen: 'Bag on a desk' }], shot_list: ['Close-up of the stitching'],
              tiktok: platform === 'tiktok' ? { display_name: 'Kemi Leather', spark_ads: 'Yes: boost the owner\'s own post so likes stay on their account.' } : null,
              youtube: platform === 'youtube' ? {
                format: 'shorts', headlines: ['Totes for the office', 'Handmade in Lagos', 'Delivered in 2 days'],
                long_headlines: ['Handmade leather totes for working women', 'Order on WhatsApp, delivered in Lagos', 'Built to carry a laptop every day'],
                descriptions: ['Real leather, hand-stitched.', 'Delivery across Lagos in 2 days.', 'Message us on WhatsApp to order.'], business_name: 'Kemi Leather Works',
              } : null,
            }))),
          };
          break;
        }
        case 'creative_direction':
          output = { concept: 'A woman at a Lagos office desk lifts the tote', prompt: 'Candid phone photo of a Nigerian woman in her thirties at an office desk in Lagos, lifting a brown leather tote, window daylight, shot at eye level.',
            reference_ids: [], avoid: ['studio backdrop'], motion: 'She lifts the bag slightly and smiles.', duration_s: 6 };
          break;
        case 'creative_review':
          output = { natural: 8, brand_fit: 8, matches_brief: 9, ai_tells: [], verdict: 'keep', fix: '', summary: 'Looks like a real office photo; the bag matches your pictures.' };
          break;
        case 'creative_learn':
          output = { notes: '- Prefers real Lagos office settings in daylight.\n- Keep the logo small, on the bag itself.' };
          break;
        case 'interview_prefill':
          output = { business_type: 'fashion_retail', what_they_sell: 'Handmade leather tote bags', target_customer: 'Working women 25–40 in Lagos who carry a laptop to the office.',
            price_ngn: null, evidence: 'Most of your recent ads sell leather tote bags.' };
          break;
        case 'interview_followup':
          output = { questions: [
            { question: 'Which do you want to advertise first: ready-made bags or custom orders?', why: 'So the ads lead with one clear offer.' },
            { question: 'Do you give any guarantee on the stitching or leather?', why: 'A guarantee answers the biggest worry buyers have.' },
          ] };
          break;
        case 'tracking_plan':
          output = { converts_where: 'whatsapp', conversion: 'A WhatsApp conversation started', objective: 'Engagement — Messaging apps (WhatsApp)', steps: ['Use click-to-WhatsApp ads'], link_tags: null, record_sales: 'Label each chat by ad', how_to_read_results: 'Wait 5 days',
            other_platforms: /"tiktok"/.test(req.user) ? [{ platform: 'tiktok', objective: 'Traffic to a page with a WhatsApp button', steps: ['Give each ad its own opening phrase'] }] : [] };
          break;
        default:
          output = {};
      }
      return { provider: 'fake', model: req.model, output, usage: { input: 1000, output: 500, cacheWrite: 0, cacheRead: 0 } };
    },
  };
}
