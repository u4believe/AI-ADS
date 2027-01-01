/** What media does with other services' events. */
import type { Db } from '../../core/db.ts';
import type { Handlers } from '../../platform/bus.ts';
import { once } from '../../platform/inbox.ts';
import type { Envelope } from '../../platform/events.ts';
import { deleteBytes } from './store.ts';

export function mediaHandlers(db: Db): Handlers {
  return {
    // "Delete my data": every upload, picture, video, banner and preference note of the business, files included.
    'business.deleted': async (e) => {
      const { client_id } = (e as Envelope<'business.deleted'>).data;
      const keys: (string | null)[] = [];
      await once(db, e, async (q) => {
        for (const r of await q.all<{ k: string | null }>(`SELECT blob_key AS k FROM brand_assets WHERE client_id = ? UNION ALL SELECT blob_key FROM creatives WHERE client_id = ?
            UNION ALL SELECT v.blob_key FROM video_scenes v JOIN creatives c ON c.id = v.creative_id WHERE c.client_id = ?
            UNION ALL SELECT base_blob_key FROM banner_sets WHERE client_id = ? UNION ALL SELECT b.blob_key FROM banners b JOIN banner_sets s ON s.id = b.set_id WHERE s.client_id = ?`,
          [client_id, client_id, client_id, client_id, client_id])) keys.push(r.k);
        await q.run('DELETE FROM banner_sets WHERE client_id = ?', [client_id]);   // its banners go with it
        await q.run('DELETE FROM creatives WHERE client_id = ?', [client_id]);   // and its scenes
        await q.run('DELETE FROM brand_assets WHERE client_id = ?', [client_id]);
        await q.run('DELETE FROM creative_profiles WHERE client_id = ?', [client_id]);
        await q.run('DELETE FROM jobs WHERE client_id = ?', [client_id]);
      });
      await deleteBytes(keys);
    },
  };
}
