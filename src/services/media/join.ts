/** Joins video clips into one MP4 with ffmpeg (the ffmpeg-static package, or FFMPEG_PATH). */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const binary = (): string => process.env.FFMPEG_PATH?.trim() || (createRequire(import.meta.url)('ffmpeg-static') as string);

function run(args: string[], anyExit = false): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binary(), ['-hide_banner', '-nostdin', ...args], { timeout: 5 * 60_000, maxBuffer: 20_000_000 }, (err, _out, stderr) =>
      err && !(anyExit && typeof err.code === 'number') ? reject(new Error(`ffmpeg: ${stderr.trim().split('\n').slice(-2).join(' ') || err.message}`.slice(0, 400))) : resolve(stderr));
  });
}

/**
 * Every clip is brought to the same size, frame rate and sound format first (a silent one gets silence), or the joined
 * video would stutter. The bit rate keeps a minute under 36 MB: Supabase's usual limit is 50 MB a file.
 */
export async function joinClips(clips: Buffer[], aspect: string): Promise<Buffer> {
  const [w, h] = aspect === '16:9' ? [1280, 720] : [720, 1280];
  const dir = await mkdtemp(join(tmpdir(), 'craft-video-'));
  try {
    for (const [i, clip] of clips.entries()) {
      const src = join(dir, `in${i}.mp4`);
      await writeFile(src, clip);
      const about = await run(['-i', src], true);   // exits 1 without an output: it only describes the file
      const sound = /Stream #0.*Audio:/.test(about);
      const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(about);
      if (!d) throw new Error('A clip could not be read.');
      const seconds = String(Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]));
      await run(['-i', src, ...(sound ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
        '-map', '0:v:0', '-map', sound ? '0:a:0' : '1:a:0', ...(sound ? ['-af', `apad=whole_dur=${seconds}`] : []), '-t', seconds,   // not -shortest: it let the sound run on past the picture
        '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '4500k', '-bufsize', '9000k', '-threads', '2',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', join(dir, `part${i}.mp4`)]);
    }
    await writeFile(join(dir, 'list.txt'), clips.map((_, i) => `file 'part${i}.mp4'`).join('\n'));
    await run(['-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', join(dir, 'out.mp4')]);
    return await readFile(join(dir, 'out.mp4'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** A large clip made smaller (Muse's run to 22 MB for 15 s). If that fails, the clip is kept as it came. */
export async function shrinkClip(clip: Buffer, aspect: string, above = 10_000_000): Promise<Buffer> {
  if (clip.length <= above) return clip;
  try {
    const out = await joinClips([clip], aspect);
    return out.length < clip.length ? out : clip;
  } catch (err) { console.error('Video kept at full size:', err instanceof Error ? err.message : err); return clip; }
}
