/** Server-side helpers for the web app: one database pool per process, the session, and owner tool calls. */
import { randomUUID } from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { sessionFor, type Session } from '../core/auth.ts';
import { openDb, type Db } from '../core/db.ts';
import { learning, migrateAll } from '../core/services.ts';
import { runTool, type Platform, type ToolOutcome } from '../core/gate.ts';
import { listCampaigns } from '../core/pipeline/step.ts';
import { openPlatform } from '../core/platform.ts';
import { TOOLS } from '../core/tools/index.ts';

export const SESSION_COOKIE = 'aiads_session';

const g = globalThis as unknown as { __aiads?: { platform: Platform; ready: Promise<unknown> } };

/** One pool per server process (and per hot reload), migrated before first use. */
export async function platform(): Promise<Platform> {
  if (!g.__aiads) {
    const db = openDb();
    g.__aiads = { platform: openPlatform(db), ready: migrateAll(db) };
    // Request counts and a heartbeat for the SLI page, once per web process.
    void Promise.all([import('../platform/observe.ts'), import('../core/activity.ts')]).then(([{ flushStats, heartbeat }, { flushActivity }]) => {
      setInterval(() => { void flushStats(db); void flushActivity(db); }, 60_000).unref();
      setInterval(() => void heartbeat(db, 'web'), 30_000).unref();
      void heartbeat(db, 'web');
    });
  }
  await g.__aiads.ready;
  return g.__aiads.platform;
}
export const db = async (): Promise<Db> => (await platform()).db;
/** The learning store, for the back office's Ad results and Ad library. */
export const learningDb = async (): Promise<Db> => { await platform(); return learning(); };

/** Read once per request, so the layout and the page share one session. */
export const currentSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return sessionFor(await db(), token);
});

export async function requireOwner(): Promise<Session> {
  const s = await currentSession();
  if (!s) redirect('/login');
  return s;
}

export async function requireAdmin(): Promise<Session> {
  const s = await requireOwner();
  if (!s.isAdmin) redirect('/dashboard');
  return s;
}

/**
 * Calls a platform tool as the owner's logged-in screen. The business comes from the session,
 * never from the form — the same gate the agents go through.
 */
export async function asOwner(session: Session, tool: string, input: Record<string, unknown> = {}): Promise<ToolOutcome> {
  const changes = TOOLS.get(tool)?.changes;
  return runTool(await platform(), TOOLS, { clientId: session.clientId, role: 'owner_ui' }, tool, changes ? { request_id: randomUUID(), ...input } : input);
}

/** Like asOwner, but returns the result or throws the refusal as an Error for the page's error view. */
export async function asOwnerOk<T = any>(session: Session, tool: string, input: Record<string, unknown> = {}): Promise<T> {
  const out = await asOwner(session, tool, input);
  if (!out.ok) throw new Error(out.message);
  return out.result as T;
}

const OWNER_TURN = new Set(['offer_approval', 'angle_approval', 'selection']);
export interface CampaignRow { id: string; goal: string | null; created_at: Date; stage: string; failed: boolean; needsOwner: boolean; href: string }

/** The owner's campaigns, newest first, and whether each is waiting for them. Read once per page, however many parts ask. */
export const campaignsOf = cache(async (session: Session): Promise<CampaignRow[]> => {
  return (await listCampaigns(await db(), session.clientId)).map((c) => {
    const failed = c.job_status === 'failed' && c.stage !== 'complete';
    return { ...c, failed, needsOwner: failed || OWNER_TURN.has(c.stage), href: c.stage === 'complete' ? `/campaigns/${c.id}/package` : `/campaigns/${c.id}` };
  });
});

export const naira = (n: number | null | undefined) => (typeof n === 'number' ? `₦${Math.round(n).toLocaleString('en-NG')}` : '—');
export const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
