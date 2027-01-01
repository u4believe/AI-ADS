/**
 * Videos longer than one clip: each scene is rendered on its own, then all are joined in order. The worker calls
 * advanceScenes every minute. Each step is claimed with an UPDATE, so several workers never start, charge or join twice.
 */
import { pollVideo, startVideo, type MediaResult } from '../../core/ai/media.ts';
import type { InputImage } from '../../core/ai/gateway.ts';
import type { Db } from '../../core/db.ts';
import { emit } from '../../platform/outbox.ts';
import { joinClips } from './join.ts';
import { deleteBytes, loadBytes, saveBytes } from './store.ts';

const MAX_TRIES = 2;
type Charge = (db: Db, clientId: string, campaignId: string, task: string, m: MediaResult, prompt: string) => Promise<void>;
type References = (creativeId: number) => Promise<InputImage[]>;
const text = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

export async function advanceScenes(db: Db, references: References, charge: Charge, fetchImpl: typeof fetch = fetch): Promise<number> {
  // A process that stopped halfway leaves its claim behind: give it back.
  await db.run("UPDATE video_scenes SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END, error = 'Interrupted.', updated_at = now() WHERE status = 'starting' AND updated_at < now() - interval '10 minutes'", [MAX_TRIES]);

  const retry = (id: number, error: string) =>
    db.run("UPDATE video_scenes SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'queued' END, video_job = NULL, error = ?, updated_at = now() WHERE id = ?", [MAX_TRIES, error, id]);

  const waiting = await db.all<{ id: number; creative_id: number }>("SELECT id, creative_id FROM video_scenes WHERE status = 'queued' ORDER BY id LIMIT 16");
  const pictures = new Map<number, InputImage[]>();
  for (const { id, creative_id } of waiting) {
    const s = await db.one<{ prompt: string; seconds: number; aspect: string }>(
      "UPDATE video_scenes SET status = 'starting', attempts = attempts + 1, updated_at = now() WHERE id = ? AND status = 'queued' RETURNING prompt, seconds, aspect", [id]);
    if (!s) continue;
    try {
      if (!pictures.has(creative_id)) pictures.set(creative_id, await references(Number(creative_id)));
      const job = await startVideo({ prompt: s.prompt, aspectRatio: s.aspect, durationS: s.seconds, pictures: pictures.get(creative_id)! }, fetchImpl);
      await db.run("UPDATE video_scenes SET status = 'rendering', video_job = ?, updated_at = now() WHERE id = ?", [job.pollingUrl, id]);
    } catch (err) { await retry(id, text(err)); }
  }

  const rendering = await db.all<{ id: number; video_job: string; prompt: string; client_id: string; campaign_id: string; late: boolean }>(
    `SELECT s.id, s.video_job, s.prompt, c.client_id, c.campaign_id, s.updated_at < now() - interval '30 minutes' AS late
       FROM video_scenes s JOIN creatives c ON c.id = s.creative_id WHERE s.status = 'rendering' ORDER BY s.id LIMIT 40`);
  for (const r of rendering) {
    try {
      const v = await pollVideo(r.video_job, fetchImpl);
      if (v.status === 'failed') await retry(r.id, v.error);
      else if (v.status === 'working') { if (r.late) await db.run("UPDATE video_scenes SET status = 'failed', error = 'The video took too long.' WHERE id = ?", [r.id]); }
      else {
        const stored = await saveBytes(r.client_id, v.mime, v.data, fetchImpl);
        const mine = await db.run("UPDATE video_scenes SET status = 'ready', mime = ?, data = ?, blob_key = ?, updated_at = now() WHERE id = ? AND status = 'rendering'", [v.mime, stored.data, stored.blob_key, r.id]);
        if (mine) await charge(db, r.client_id, r.campaign_id, 'creative_video', v, r.prompt);
        else await deleteBytes([stored.blob_key]);
      }
    } catch (err) { console.error(`Video scene ${r.id}: ${text(err)}`); }
  }

  // Join once every scene has ended. All are waited for even if one failed, so that every clip made is charged.
  const ended = await db.all<{ id: number }>(
    `SELECT c.id FROM creatives c WHERE c.status = 'rendering' AND EXISTS (SELECT 1 FROM video_scenes s WHERE s.creative_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM video_scenes s WHERE s.creative_id = c.id AND s.status NOT IN ('ready', 'failed')) ORDER BY c.id LIMIT 5`);
  let finished = 0;
  for (const { id } of ended) {
    const c = await db.one<{ client_id: string; campaign_id: string }>(
      "UPDATE creatives SET video_job = 'joining', updated_at = now() WHERE id = ? AND status = 'rendering' AND (video_job = 'scenes' OR updated_at < now() - interval '30 minutes') RETURNING client_id, campaign_id", [id]);
    if (!c) continue;
    const scenes = await db.all<{ n: number; status: string; aspect: string; error: string | null; data: Buffer | null; blob_key: string | null }>(
      'SELECT n, status, aspect, error, data, blob_key FROM video_scenes WHERE creative_id = ? ORDER BY n', [id]);
    try {
      const bad = scenes.find((s) => s.status === 'failed');
      if (bad) throw new Error(`Scene ${bad.n} of ${scenes.length} could not be made: ${bad.error ?? 'unknown error'}`);
      const clips: Buffer[] = [];
      for (const s of scenes) {
        const bytes = await loadBytes(s, fetchImpl);
        if (!bytes) throw new Error(`Scene ${s.n} is missing.`);
        clips.push(bytes);
      }
      const stored = await saveBytes(c.client_id, 'video/mp4', await joinClips(clips, scenes[0]!.aspect), fetchImpl);
      await db.tx(async (q) => {
        await q.run("UPDATE creatives SET status = 'ready', mime = 'video/mp4', data = ?, blob_key = ?, video_job = NULL, updated_at = now() WHERE id = ?", [stored.data, stored.blob_key, id]);
        await emit(q, 'media', 'media.ready', { client_id: c.client_id, kind: 'creative', id: Number(id), campaign_id: c.campaign_id }, `media.ready:creative:${id}`);
      });
      finished++;
    } catch (err) {
      await db.run("UPDATE creatives SET status = 'failed', error = ?, video_job = NULL, updated_at = now() WHERE id = ?", [text(err), id]);
    }
    await db.run('DELETE FROM video_scenes WHERE creative_id = ?', [id]);   // the joined video replaces them
    await deleteBytes(scenes.map((s) => s.blob_key));
  }
  return finished;
}
