import { createHash } from 'node:crypto';
import { z } from 'zod';
import { defineTool, Refusal } from '../gate.ts';
import { learning } from '../services.ts';
import { checkSimilarity } from '../similarity.ts';

const label = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,40}$/, 'must be a short lowercase label such as fashion_retail');
export const PATTERN_STAGES = ['offer', 'angle', 'hook', 'copy'] as const;

export const patternTools = [
  defineTool({
    name: 'search_patterns',
    group: 'patterns',
    changes: false,
    description:
      'Returns what the pattern library has learned for a business type and pipeline stage: the strongest patterns to follow (strongest first, with how many real ads that kept running for 30+ days showed each, and how many were stopped within a week), and separately the patterns to avoid — ones seen mostly in ads that did not last, with the weak spots seen in them. Use it before proposing offers or angles or writing hooks, then call get_pattern for the ones worth following. Patterns are structures to follow in original wording — never text to copy. Includes patterns filed under "general" that suit any business.',
    input: z.object({
      business_type: label.describe('The business_type from the business profile.'),
      stage: z.enum(PATTERN_STAGES).describe('What you are about to produce.'),
      language_style: label.optional().describe('Only patterns in this language style, e.g. pidgin.'),
      limit: z.number().int().min(1).max(10).default(5),
    }),
    async run(ctx, { business_type, stage, language_style, limit }) {
      const cols = 'id, name, business_type, language_style, hook_type, offer_type, proof_type, strength, summary, winners AS proven_in_long_running_ads, losers AS seen_in_ads_stopped_early';
      const where = "business_type IN (?, 'general') AND stage = ? AND (?::text IS NULL OR language_style = ?)";
      const args = [business_type, stage, language_style ?? null, language_style ?? null];
      const patterns = await learning().all(`SELECT ${cols} FROM patterns WHERE ${where} AND losers <= winners
        ORDER BY strength DESC, winners DESC, (business_type = ?) DESC LIMIT ?::int`, [...args, business_type, limit]);
      const avoid = await learning().all(`SELECT id, name, summary, losers AS seen_in_ads_stopped_early, winners AS proven_in_long_running_ads, why_it_fails
        FROM patterns WHERE ${where} AND losers > winners ORDER BY losers DESC, (business_type = ?) DESC LIMIT 3`, [...args, business_type]);
      return { patterns, avoid };
    },
  }),

  defineTool({
    name: 'get_policy_lessons',
    group: 'patterns',
    changes: false,
    description:
      'Returns the most common reasons real ads were removed by the ad platforms (from Google\'s Ads Transparency data), most common first. Use it when writing or scoring ads, to stay clear of what gets ads taken down. Empty until the reference data has been imported.',
    input: z.object({ limit: z.number().int().min(1).max(30).default(12) }),
    async run(ctx, { limit }) {
      const row = await learning().one<{ data: { category: string; reason: string; ads: number }[]; fetched: string }>(
        "SELECT data, to_char(fetched_at, 'YYYY-MM-DD') AS fetched FROM library_stats WHERE source = 'google_bq' AND name = 'removal_reasons'");
      return { removal_reasons: (row?.data ?? []).slice(0, limit), source: row ? `Google Ads Transparency, fetched ${row.fetched}` : null };
    },
  }),

  defineTool({
    name: 'get_pattern',
    group: 'patterns',
    changes: false,
    description: 'Returns one pattern in full: its structure, a fill-in template, and why it works. Use it after search_patterns, for a pattern you intend to follow.',
    input: z.object({ pattern_id: z.string().max(64).describe('An id from search_patterns.') }),
    async run(ctx, { pattern_id }) {
      const row = await learning().one('SELECT id, name, business_type, stage, language_style, hook_type, offer_type, proof_type, strength, summary, template, why_it_works, last_seen FROM patterns WHERE id = ?', [pattern_id]);
      if (!row) throw new Refusal(`No pattern "${pattern_id}". Use an id returned by search_patterns.`);
      return row;
    },
  }),

  defineTool({
    name: 'check_similarity',
    group: 'patterns',
    changes: false,
    description:
      'Compares a draft hook to stored outside ads and to other businesses\' hooks, and says whether it is ok, similar, or a near-copy. Use it on a draft before save_hooks, which refuses near-copies. It returns a score and the kind of source only — never the matching text.',
    input: z.object({ text: z.string().trim().min(5).max(300).describe('The draft hook.') }),
    run: (ctx, { text }) => checkSimilarity(ctx.q, ctx.caller.clientId, text),
  }),

  defineTool({
    name: 'get_saturation',
    group: 'patterns',
    changes: false,
    description:
      'Says how heavily a pattern is already used by businesses of one type on this platform, so you can avoid giving competing businesses the same ad. Use it before leaning on a pattern, and when scoring hooks. Returns counts only — never which businesses.',
    input: z.object({
      pattern_id: z.string().max(64),
      business_type: label.describe('The business type to measure within.'),
    }),
    async run(ctx, { pattern_id, business_type }) {
      if (!await learning().one('SELECT 1 FROM patterns WHERE id = ?', [pattern_id])) throw new Refusal(`No pattern "${pattern_id}".`);
      const row = await ctx.q.one('SELECT COUNT(*)::int AS hooks, COUNT(DISTINCT h.client_id)::int AS businesses FROM hooks h ' +
        "JOIN interview_answers a ON a.client_id = h.client_id AND a.question = 'business_type' AND a.answer = ? " +
        'WHERE h.pattern_id = ?', [business_type, pattern_id]) as { hooks: number; businesses: number };
      const level = row.businesses >= 5 ? 'high' : row.businesses >= 2 ? 'medium' : 'low';
      return { pattern_id, business_type, hooks_using_pattern: row.hooks, businesses_using_pattern: row.businesses, saturation: level };
    },
  }),

  defineTool({
    name: 'add_pattern',
    group: 'patterns',
    changes: true,
    description: 'Adds a pattern to the library. Admin only; never available to an agent.',
    input: z.object({
      name: z.string().trim().min(3).max(120),
      business_type: label.describe('A business type, or "general" for patterns that suit any business.'),
      stage: z.enum(PATTERN_STAGES),
      language_style: label,
      hook_type: label.optional(),
      offer_type: label.optional(),
      proof_type: label.optional(),
      last_seen: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('The date an ad using this pattern was last seen running, YYYY-MM-DD.'),
      strength: z.number().min(0).max(1).describe('How strong the evidence is, 0 to 1.'),
      summary: z.string().trim().min(10).max(500),
      template: z.string().trim().min(5).max(1500).describe('The structure with blanks, in your own words — not a copied ad.'),
      why_it_works: z.string().trim().min(10).max(1500),
    }),
    async run(ctx, p) {
      // The learning store commits on its own, so the id comes from the content: a retry cannot add the pattern twice.
      const patternId = `pat_${createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 16)}`;
      await learning().run('INSERT INTO patterns (id, name, business_type, stage, language_style, hook_type, offer_type, proof_type, strength, summary, template, why_it_works, last_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?::date) ON CONFLICT (id) DO NOTHING', [patternId, p.name, p.business_type, p.stage, p.language_style, p.hook_type ?? null, p.offer_type ?? null, p.proof_type ?? null, p.strength, p.summary, p.template, p.why_it_works, p.last_seen ?? null]);
      return { pattern_id: patternId };
    },
  }),
];
