/** Site reports and human checks, per business, in Postgres. */
import type { Q } from '../db.ts';
import type { ManualChecks } from './manual.ts';
import type { SiteReport } from './report.ts';

export async function saveReport(q: Q, clientId: string, r: SiteReport): Promise<number> {
  const row = await q.one<{ id: number }>(
    'INSERT INTO site_reports (client_id, domain, bucket, verdict, quality_score, report) VALUES (?,?,?,?,?,?::jsonb) RETURNING id',
    [clientId, r.domain, r.assessment.bucket, r.assessment.verdict, r.assessment.qualityScore, r]);
  return row!.id;
}

export async function latestReport(q: Q, clientId: string, domain: string, maxAgeDays: number) {
  return q.one<{ id: number; quality_score: number; verdict: string; report: any; created_at: string }>(
    `SELECT id, quality_score, verdict, report, created_at FROM site_reports
     WHERE client_id = ? AND domain = ? AND created_at > now() - make_interval(days => ?::int) ORDER BY created_at DESC LIMIT 1`,
    [clientId, domain, maxAgeDays]);
}

export async function getManualChecks(q: Q, clientId: string, domain: string): Promise<ManualChecks | null> {
  const row = await q.one<{ checks: ManualChecks }>('SELECT checks FROM site_manual_checks WHERE client_id = ? AND domain = ?', [clientId, domain]);
  return row?.checks ?? null;
}

/** Merges new findings into this business's record for a site. Notes and sightings accumulate; other fields are replaced. */
export async function recordManualChecks(q: Q, clientId: string, domain: string, patch: Omit<Partial<ManualChecks>, 'domain' | 'updatedAt'>): Promise<ManualChecks> {
  const existing = await getManualChecks(q, clientId, domain);
  const merged: ManualChecks = { ...(existing ?? { domain, updatedAt: '' }), ...patch, domain, updatedAt: new Date().toISOString() };
  if (patch.analyticsObservations && existing?.analyticsObservations) merged.analyticsObservations = { ...existing.analyticsObservations, ...patch.analyticsObservations };
  if (patch.notes && existing?.notes) merged.notes = [...existing.notes, ...patch.notes];
  if (patch.livePlacementVerifiedAt && existing?.livePlacementVerifiedAt) merged.livePlacementVerifiedAt = [...existing.livePlacementVerifiedAt, ...patch.livePlacementVerifiedAt];
  await q.run(
    `INSERT INTO site_manual_checks (client_id, domain, checks) VALUES (?,?,?::jsonb)
     ON CONFLICT (client_id, domain) DO UPDATE SET checks = excluded.checks, updated_at = now()`, [clientId, domain, merged]);
  return merged;
}

// ---- Saved agency work: media plans, creative briefs, tracking plans ------------------------------------------------

export type WorkKind = 'media_plan' | 'creative_brief' | 'tracking_plan';

export async function saveWork(q: Q, clientId: string, kind: WorkKind, input: unknown, output: unknown): Promise<number> {
  const row = await q.one<{ id: number }>('INSERT INTO open_web_work (client_id, kind, input, output) VALUES (?,?,?::jsonb,?::jsonb) RETURNING id',
    [clientId, kind, JSON.stringify(input), JSON.stringify(output)]);
  return row!.id;
}

/** The business's latest piece of work of a kind, or the one asked for by id (only if it is theirs). */
export async function latestWork<T = any>(q: Q, clientId: string, kind: WorkKind, id?: number): Promise<{ id: number; input: any; output: T; created_at: string } | null> {
  return (await q.one(`SELECT id, input, output, to_char(created_at, 'DD Mon YYYY, HH24:MI') AS created_at FROM open_web_work
                 WHERE client_id = ? AND kind = ? ${id ? 'AND id = ?' : ''} ORDER BY created_at DESC LIMIT 1`, id ? [clientId, kind, id] : [clientId, kind])) ?? null;
}
