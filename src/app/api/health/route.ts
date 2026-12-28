import { platform } from '../../../web/server.ts';

/**
 * For the uptime monitor (UptimeRobot, Better Stack…): 200 when the web app reaches its database and the worker has
 * checked in within two minutes, otherwise 503. Says nothing about any business.
 */
export async function GET() {
  try {
    const { db } = await platform();
    const hb = await db.one<{ s: number | null }>("SELECT EXTRACT(EPOCH FROM now() - MAX(beat_at))::int AS s FROM heartbeats WHERE service = 'core'");
    const workerOk = hb?.s !== null && hb!.s! < 120;
    return Response.json({ ok: workerOk, database: true, worker_seconds_ago: hb?.s ?? null }, { status: workerOk ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, database: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
