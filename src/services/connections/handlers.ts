/** What the connections service does with other services' events. */
import type { Db } from '../../core/db.ts';
import type { Handlers } from '../../platform/bus.ts';
import type { Envelope } from '../../platform/events.ts';
import { once } from '../../platform/inbox.ts';
import { CONN_PLATFORMS, disconnect } from './connections.ts';

export function connectionHandlers(db: Db): Handlers {
  return {
    // "Delete my data": access revoked at the platforms where they allow it, then every token and result deleted.
    'business.deleted': async (e) => {
      const { client_id } = (e as Envelope<'business.deleted'>).data;
      if (await db.one('SELECT 1 FROM inbox WHERE event_id = ?', [e.id])) return;
      for (const p of CONN_PLATFORMS) await disconnect(db, client_id, p).catch(() => {});
      await once(db, e, async (q) => {
        await q.run('DELETE FROM ad_connections WHERE client_id = ?', [client_id]);
        await q.run('DELETE FROM connected_ad_results WHERE client_id = ?', [client_id]);
        await q.run('DELETE FROM oauth_states WHERE client_id = ?', [client_id]);
      });
    },
  };
}
