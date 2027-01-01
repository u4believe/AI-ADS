/** The connections service's internal API: the ConnectionsApi contract over signed HTTP (src/platform/internal.ts). */
import type { Server } from 'node:http';
import { serve, ServiceError, type Routes } from '../../platform/internal.ts';
import { ConnectionRefusal, LocalConnections } from './api.ts';
import { CONN_PLATFORMS, type ConnPlatform } from './connections.ts';

const cid = (b: any) => { if (!b?.clientId || typeof b.clientId !== 'string') throw new ServiceError(400, 'invalid', 'Which business?'); return b.clientId as string; };
const plat = (b: any) => { if (!CONN_PLATFORMS.includes(b?.platform)) throw new ServiceError(400, 'invalid', 'Unknown platform.'); return b.platform as ConnPlatform; };
const plain = async <T>(fn: () => Promise<T>) => { try { return await fn(); } catch (e) { if (e instanceof ConnectionRefusal) throw new ServiceError(409, 'refused', e.message); throw e; } };

export function connectionRoutes(c: LocalConnections): Routes {
  // Each call carries the calling service's name; tokens are recorded against it.
  const as = (caller: string) => new LocalConnections(c.db, caller);
  return {
    'POST /setup': (b) => c.setup(plat(b)),
    'POST /start': async (b) => ({ url: await plain(() => c.start(cid(b), plat(b), b.returnTo ?? null)) }),
    'POST /finish': (b) => plain(() => c.finish(cid(b), plat(b), String(b.state ?? ''), String(b.code ?? ''))),
    'POST /list': async (b) => ({ connections: await c.list(cid(b)) }),
    'POST /results': async (b) => ({ rows: await c.results(cid(b)) }),
    'POST /daily': async (b) => ({ rows: await c.daily(cid(b)) }),
    'POST /choose': async (b) => { await plain(() => c.choose(cid(b), plat(b), String(b.accountId ?? ''))); return {}; },
    'POST /sync': (b) => plain(() => c.sync(cid(b), plat(b))),
    'POST /disconnect': async (b) => { await c.disconnect(cid(b), plat(b)); return {}; },
    'POST /token': async (b, _q, caller) => ({ token: await plain(() => as(caller).accessToken(cid(b), plat(b), String(b.purpose ?? 'unspecified'))) }),
    'POST /slis': async () => ({ slis: await c.slis() }),
  };
}

export const startConnectionsServer = (c: LocalConnections, port: number): Server =>
  serve(port, connectionRoutes(c), { 'GET /health': async () => {
    const up = await c.db.one('SELECT 1 AS ok').then(() => true, () => false);
    return { status: up ? 200 : 503, body: { ok: up, service: 'connections' } };
  } });
