/** The creative studio: Astra directs and reviews, a media model generates, the owner decides, Craft learns. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createGateway, type Provider, type ProviderRequest } from '../src/core/ai/gateway.ts';
import { placeholderPng } from '../src/core/ai/media.ts';
import { aspectFor, decide, learnPreferences, pollRenders, requestImages as request, requestVideo, runCreative } from '../src/services/media/creative.ts';
import { shrinkClip } from '../src/services/media/join.ts';
import { creativeContext } from '../src/core/studio.ts';
import { setup } from './helpers.ts';

const p = await setup();
const mdb = p.mediaDb;
/** Core sends the ad and the business with each request; media keeps them. */
const requestImages = async (_db: unknown, client: string, campaign: string, hook: string, platform: string) =>
  request(mdb, client, campaign, hook, platform, await creativeContext(p.db, client, campaign, hook, platform));
process.env.OPENROUTER_API_KEY = 'sk-or-test';
delete process.env.AIADS_FAKE_AI;

const CAMPAIGN = 'cmp_studio_test';
await p.db.run(`INSERT INTO campaigns (id, client_id, copy_and_briefs) VALUES (?, 'demo', ?::jsonb)`, [CAMPAIGN, JSON.stringify({ ads: [
  { hook_id: 'hk_1', platform: 'instagram', primary_text: 'Handmade totes. Send us a WhatsApp message.', shot_list: ['Close-up of the stitching', 'Woman lifts the bag at her desk'],
    video_script: [{ time: '0-3s', spoken: 'Your laptop deserves better', on_screen: 'Bag on desk' }] },
] })]);
await mdb.run("INSERT INTO brand_assets (client_id, kind, name, mime, data) VALUES ('demo', 'logo', 'logo.png', 'image/png', ?), ('demo', 'product', 'tote.png', 'image/png', ?)", [placeholderPng('1:1'), placeholderPng('1:1')]);

/** The director (Qwen4 Max) as a stand-in: records what it was sent; the first review asks for a redo. */
function astra() {
  const seen: ProviderRequest[] = [];
  let reviews = 0;
  const provider: Provider = { name: 'astra', serves: () => true, async complete(req) {
    seen.push(req);
    const out: Record<string, unknown> = {
      creative_direction: { concept: 'Office desk, daylight', prompt: 'Candid phone photo of a woman lifting a brown leather tote at a Lagos office desk.', reference_ids: [], avoid: ['studio'], motion: 'She lifts the bag and smiles.', duration_s: 40 },
      creative_review: req.task !== 'creative_review' ? null : ++reviews === 1
        ? { natural: 5, brand_fit: 6, matches_brief: 8, ai_tells: ['waxy skin'], verdict: 'redo', fix: 'Real skin texture.', summary: 'Too smooth.' }
        : { natural: 8, brand_fit: 9, matches_brief: 9, ai_tells: [], verdict: 'keep', fix: '', summary: 'Looks like a real office photo.' },
      creative_learn: { notes: '- Likes real Lagos offices in daylight.' },
    };
    return { provider: 'astra', model: req.model, output: out[req.task], usage: { input: 100, output: 50, cacheWrite: 0, cacheRead: 0 } };
  } };
  return { provider, seen };
}

/** OpenRouter's media APIs as a stand-in. */
function media() {
  const calls: { url: string; body: any }[] = [];
  let polls = 0;
  const f = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.endsWith('/api/v1/images')) return Response.json({ data: [{ b64_json: placeholderPng('4:5').toString('base64'), media_type: 'image/png' }], usage: { cost: 0.04 } });
    if (url.endsWith('/api/v1/videos')) return Response.json({ id: 'vid1', polling_url: 'https://openrouter.ai/api/v1/videos/vid1', status: 'pending' }, { status: 202 });
    if (url.endsWith('/videos/vid1')) return Response.json(++polls === 1 ? { status: 'in_progress' } : { status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/vid1/content?index=0'], usage: { cost: 0.5 } });
    if (url.includes('/content')) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { headers: { 'content-type': 'video/mp4' } });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test('the right shape for each platform; videos are vertical except YouTube in-stream', () => {
  assert.equal(aspectFor('instagram', 'image'), '4:5');
  assert.equal(aspectFor('tiktok', 'image'), '9:16');
  assert.equal(aspectFor('instagram', 'video'), '9:16');
  assert.equal(aspectFor('youtube', 'video', 'skippable_in_stream'), '16:9');
});

test('a picture: Qwen4 Max sees the references and directs; GPT Image makes it; it is checked, redone once, and charged', async () => {
  const a = astra();
  const m = media();
  const gateway = createGateway(mdb, [a.provider]);
  const [first] = await requestImages(p.db, 'demo', CAMPAIGN, 'hk_1', 'instagram');
  await runCreative(mdb, gateway, 'demo', first, m.f);

  const direction = a.seen.find((r) => r.task === 'creative_direction')!;
  assert.equal(direction.model, 'qwen/qwen4-max', 'Qwen4 Max directs');
  assert.equal(direction.images?.length, 2, 'it is shown the owner\'s reference pictures');
  assert.match(direction.user, /Close-up of the stitching/);
  const images = m.calls.filter((c) => c.url.endsWith('/images'));
  assert.equal(images.length, 2, 'the weak first try was redone once');
  assert.equal(images[0].body.aspect_ratio, '4:5');
  assert.equal(images[0].body.model, 'openai/gpt-image-2.5-sunburst');
  assert.equal(images[0].body.input_references.length, 2, 'the references go to the image model');
  assert.match(images[1].body.prompt, /Fix from the last try: Real skin texture/);
  assert.equal(a.seen.filter((r) => r.task === 'creative_review')[0].images?.length, 3, 'the review sees the result beside the references');

  const c = await mdb.one<any>('SELECT status, review, mime FROM creatives WHERE id = ?', [first]);
  assert.deepEqual([c.status, c.mime, c.review.verdict], ['ready', 'image/png', 'keep'], 'the better take is kept');
  const media$ = await mdb.one<{ n: number; usd: number }>("SELECT COUNT(*)::int AS n, SUM(cost_usd_micro)::int AS usd FROM ai_requests WHERE task = 'creative_image' AND client_id = 'demo'");
  assert.deepEqual([media$!.n, media$!.usd], [2, 80000], 'each generated picture is logged and charged');
});

test('a video animates a chosen picture; it is collected when the render finishes', async () => {
  const a = astra();
  const m = media();
  const gateway = createGateway(mdb, [a.provider]);
  const picture = (await mdb.one<{ id: number }>("SELECT id FROM creatives WHERE client_id = 'demo' AND status = 'ready' AND kind = 'image' LIMIT 1"))!.id;
  await assert.rejects(requestVideo(mdb, 'rival', picture), /Choose a finished picture/, 'only the owner\'s own pictures');
  const video = await requestVideo(mdb, 'demo', picture);
  await runCreative(mdb, gateway, 'demo', video, m.f);
  const start = m.calls.find((c) => c.url.endsWith('/videos'))!.body;
  assert.equal(start.input_references.length, 3, 'the picture, then the product photo and logo: Muse takes references, not a first frame');
  assert.equal(start.frame_images, undefined);
  assert.equal(start.resolution, '720p', 'some models default to a lower one');
  assert.equal(start.duration, 30, 'clamped to what Muse Video 2 allows');
  assert.equal(start.model, 'meta/muse-video-2');
  assert.deepEqual(start.provider, { data_collection: 'deny' }, 'owners\' pictures go only to providers that do not train on them');
  assert.equal(start.aspect_ratio, '9:16');
  assert.equal((await mdb.one<{ s: string }>('SELECT status AS s FROM creatives WHERE id = ?', [video]))!.s, 'rendering');

  assert.equal(await pollRenders(mdb, m.f), 0, 'still rendering');
  assert.equal(await pollRenders(mdb, m.f), 1);
  const v = await mdb.one<any>('SELECT status, mime FROM creatives WHERE id = ?', [video]);
  assert.deepEqual([v.status, v.mime], ['ready', 'video/mp4']);
});

test('the owner\'s decisions teach Craft what they like, and the next direction follows it', async () => {
  const a = astra();
  const gateway = createGateway(mdb, [a.provider]);
  const picture = (await mdb.one<{ id: number }>("SELECT id FROM creatives WHERE client_id = 'demo' AND status = 'ready' AND kind = 'image' LIMIT 1"))!.id;
  await assert.rejects(decide(mdb, 'rival', picture, 'accepted'), /not ready or not yours/);
  await decide(mdb, 'demo', picture, 'accepted', 'Feels like our real office');
  assert.ok(await mdb.one("SELECT 1 FROM jobs WHERE client_id = 'demo' AND kind = 'creative_learn' AND status = 'queued'"), 'media queues the learning in its own queue');
  await learnPreferences(mdb, gateway, 'demo');
  assert.match(a.seen.find((r) => r.task === 'creative_learn')!.user, /Feels like our real office/);
  assert.equal((await mdb.one<{ notes: string }>("SELECT notes FROM creative_profiles WHERE client_id = 'demo'"))!.notes, '- Likes real Lagos offices in daylight.');

  const [next] = await requestImages(p.db, 'demo', CAMPAIGN, 'hk_1', 'instagram');
  await runCreative(mdb, gateway, 'demo', next, media().f);
  assert.match(a.seen.filter((r) => r.task === 'creative_direction').at(-1)!.user, /WHAT THIS OWNER LIKES\n- Likes real Lagos offices/);
});

test('GPT-6.3 Astra is never used for pictures and videos, not even when escalating', async () => {
  const { escalationLadder, modelFor } = await import('../src/core/ai/gateway.ts');
  for (const task of ['creative_direction', 'creative_review', 'creative_learn'] as const) {
    assert.equal(modelFor(task), 'qwen/qwen4-max');
    assert.deepEqual(escalationLadder(task), ['claude-opus-5-5']);
  }
  assert.deepEqual(escalationLadder('offers'), ['claude-opus-5-5', 'openai/gpt-6.3-astra'], 'other tasks keep the full ladder');
});

test('a one-minute video is made as four scenes, each charged once, retried once if it fails, and joined into one', async () => {
  const ff = createRequire(import.meta.url)('ffmpeg-static') as string;
  const dir = await mkdtemp(join(tmpdir(), 'craft-test-'));
  // Real clips, one second each, with and without sound: every scene a different shade of grey, to check the order.
  const clip = (n: number) => {
    const out = join(dir, `${n}.mp4`);
    execFileSync(ff, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x${(n * 28).toString(16).padStart(2, '0').repeat(3)}:s=360x640:r=24:d=1`, ...(n % 2 ? ['-f', 'lavfi', '-i', 'sine=d=0.6', '-c:a', 'aac'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out]);
    return readFileSync(out);
  };
  const scenes = Array.from({ length: 4 }, (_, i) => ({ shows: `Moment ${i + 1}`, motion: 'She turns the bag.', spoken: i === 0 ? 'Your laptop deserves better' : null }));
  const director: Provider = { name: 'astra', serves: () => true, async complete(req) {
    assert.match(req.user, /exactly 4 scenes of 15 seconds/);
    return { provider: 'astra', model: req.model, output: { concept: 'One day', prompt: 'Ada, 30, in a green dress.', reference_ids: [], avoid: [], motion: null, duration_s: null, scenes }, usage: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 } };
  } };
  const started: any[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/api/v1/videos')) { started.push(JSON.parse(String(init.body))); return Response.json({ id: 'x', polling_url: `https://openrouter.ai/api/v1/videos/job${started.length}` }, { status: 202 }); }
    const n = Number(/job(\d+)/.exec(url)![1]);
    if (url.includes('/content')) return new Response(new Uint8Array(clip(Number(/Moment (\d)/.exec(started[n - 1].prompt)![1]))), { headers: { 'content-type': 'video/mp4' } });
    if (n === 3) return Response.json({ status: 'failed', error: { message: 'busy' } });
    return Response.json({ status: 'completed', unsigned_urls: [`https://x/job${n}/content`], usage: { cost: 1.2 } });
  }) as unknown as typeof fetch;

  const picture = (await mdb.one<{ id: number }>("SELECT id FROM creatives WHERE client_id = 'demo' AND status = 'ready' AND kind = 'image' LIMIT 1"))!.id;
  await assert.rejects(requestVideo(mdb, 'demo', picture, 120), /one of the video lengths/);
  const before = (await mdb.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM ai_requests WHERE task = 'creative_video'"))!.n;
  await p.billingDb.run('UPDATE plans SET ai_cap_usd_micro = 7000000');   // room for one one-minute video (about $4.80), not two
  const video = await requestVideo(mdb, 'demo', picture, 60);
  await assert.rejects(requestVideo(mdb, 'demo', picture, 60), /allowance for this month is too low/, 'videos still being made count against the allowance');
  await runCreative(mdb, createGateway(mdb, [director]), 'demo', video, f);
  // Two workers at once must not start, charge or join anything twice.
  await Promise.all([pollRenders(mdb, f), pollRenders(mdb, f)]);
  await Promise.all([pollRenders(mdb, f), pollRenders(mdb, f)]);
  await pollRenders(mdb, f);

  assert.equal(started.length, 5, 'four scenes and one retry');
  assert.ok(started.every((s) => s.duration === 15 && /Ada, 30/.test(s.prompt) && s.input_references.length === 3));
  assert.match(started[0].prompt, /Your laptop deserves better/);
  const v = await mdb.one<any>('SELECT status, error, mime, data FROM creatives WHERE id = ?', [video]);
  assert.deepEqual([v.status, v.error, v.mime], ['ready', null, 'video/mp4']);
  assert.equal((await mdb.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM ai_requests WHERE task = 'creative_video'"))!.n - before, 4, 'each scene is charged once');
  assert.equal((await mdb.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM video_scenes'))!.n, 0, 'the scenes are cleared away');
  const joined = join(dir, 'joined.mp4');
  await writeFile(joined, v.data);
  const info = spawnSync(ff, ['-i', joined]).stderr.toString();
  assert.match(info, /Duration: 00:00:04\.[01]/); assert.match(info, /720x1280/); assert.match(info, /Audio: aac/);
  const heavy = join(dir, 'heavy.mp4');
  execFileSync(ff, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=24:d=1', '-vf', 'noise=alls=30:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '5', '-pix_fmt', 'yuv420p', heavy]);
  const big = readFileSync(heavy);
  assert.ok((await shrinkClip(big, '9:16', 0)).length < big.length / 2, 'a large clip is made smaller');
  assert.equal(await shrinkClip(v.data, '9:16'), v.data, 'a small one is left alone');
  const broken = Buffer.from('not a video');
  assert.equal(await shrinkClip(broken, '9:16', 0), broken, 'one that cannot be read is kept as it came');
  const shades = [...execFileSync(ff, ['-v', 'error', '-ss', '0.5', '-i', joined, '-vf', 'fps=1,scale=1:1,format=gray', '-f', 'rawvideo', '-'])];
  assert.deepEqual(shades, [...shades].sort((a, b) => a - b), 'the scenes play in order');
  assert.ok(new Set(shades).size === 4);
  await rm(dir, { recursive: true });
});
