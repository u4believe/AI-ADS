import type { Q } from './db.ts';
import { learning } from './services.ts';

/** At or above this, a hook is a near-copy and the server refuses to save it. */
export const NEAR_COPY = 0.75;
/** At or above this, a hook is flagged as similar (a warning, not a refusal). */
export const SIMILAR = 0.5;

function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function trigrams(text: string): Map<string, number> {
  const s = ` ${normalise(text)} `;
  const grams = new Map<string, number>();
  for (let i = 0; i + 3 <= s.length; i++) {
    const g = s.slice(i, i + 3);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return grams;
}

/** Character-trigram Dice score, 0 (unrelated) to 1 (same wording). Survives small edits and reordering. */
export function similarity(a: string, b: string): number {
  const ga = trigrams(a);
  const gb = trigrams(b);
  let shared = 0;
  let total = 0;
  for (const [g, n] of ga) {
    total += n;
    shared += Math.min(n, gb.get(g) ?? 0);
  }
  for (const n of gb.values()) total += n;
  return total === 0 ? 0 : (2 * shared) / total;
}

export interface SimilarityResult {
  score: number;
  verdict: 'ok' | 'similar' | 'near_copy';
  /** Where the closest match came from. The matching text itself is never returned. */
  closest_source: 'swipe_ad' | 'other_client_hook' | null;
}

/**
 * Compares a draft hook to the swipe file, the ad library and every other client's hooks.
 * Returns only a score and the kind of source — never the other text, which
 * would leak outside ads to the Copywriter or one client's hooks to another.
 */
export async function checkSimilarity(q: Q, clientId: string, text: string): Promise<SimilarityResult> {
  let score = 0;
  let source: SimilarityResult['closest_source'] = null;
  // Other advertisers' words: the swipe file, plus the hooks and headlines of ads saved in the ad library.
  const swipe = await learning().all(`SELECT text FROM swipe_ads
    UNION ALL SELECT analysis->>'hook' FROM library_ads WHERE analysis->>'hook' IS NOT NULL
    UNION ALL SELECT headline FROM library_ads WHERE headline IS NOT NULL`) as { text: string }[];
  for (const row of swipe) {
    const s = similarity(text, row.text);
    if (s > score) [score, source] = [s, 'swipe_ad'];
  }
  const others = await q.all('SELECT text FROM hooks WHERE client_id <> ?', [clientId]) as { text: string }[];
  for (const row of others) {
    const s = similarity(text, row.text);
    if (s > score) [score, source] = [s, 'other_client_hook'];
  }
  const rounded = Math.round(score * 100) / 100;
  const verdict = score >= NEAR_COPY ? 'near_copy' : score >= SIMILAR ? 'similar' : 'ok';
  return { score: rounded, verdict, closest_source: verdict === 'ok' ? null : source };
}
