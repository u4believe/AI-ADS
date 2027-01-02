/**
 * Draws one banner in the owner's chosen design. A layout says where the photo, the panel and the words go for this
 * shape; the words are then made as large as fits, and emojis, stickers and the logo only use the space the photo leaves
 * free, so nothing covers the headline or the button.
 *
 * Animated banners follow Google's rules for uploaded GIFs: at most 5 pictures a second, stopping within 30 seconds,
 * under 150 KB. Only the button, emoji or sticker moves, which keeps the files small.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { FONTS, ICONS, withoutEmoji, type BannerDesign } from './design.ts';

export const TARGET_BYTES = 50 * 1024;
export const HARD_LIMIT = 150 * 1000;
const FRAMES = 6, FRAME_MS = 200, LOOPS = 20;
const INK = '#141416';

interface Box { x: number; y: number; w: number; h: number }
interface Art { img: Buffer; w: number; h: number }
interface Layer extends Art { x: number; y: number; part?: 'button' | 'graphic' | 'badge' }

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);
const r = Math.round;

/** White or near-black, whichever reads better on this colour. */
export function readable(hex: string): string {
  const [a, b, c] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * a + 0.7152 * b + 0.0722 * c;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0565 ? '#ffffff' : INK;
}

/** Text as a transparent picture, as large as fits the box. */
async function textBlock(text: string, maxW: number, maxH: number, colour: string, startPt: number, font: BannerDesign['font'], align: 'left' | 'centre' = 'left'): Promise<Art | null> {
  const f = FONTS[font];
  if (maxW < 8 || maxH < 6) return null;
  const draw = async (pt: number): Promise<Art | null> => {
    const img = await sharp({ text: { text: `<span foreground="${colour}" font_weight="${f.weight}">${esc(text)}</span>`, font: `${f.family} ${pt}`, fontfile: join(process.cwd(), 'assets', 'fonts', f.file),
      rgba: true, width: r(maxW), dpi: 72, wrap: 'word', align } }).png().toBuffer();
    const m = await sharp(img).metadata();
    return m.height! <= maxH && m.width! <= maxW ? { img, w: m.width!, h: m.height! } : null;
  };
  // The largest size that fits, found by halving the range.
  let lo = 7, hi = Math.max(7, r(startPt * f.size)), best: Art | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = await draw(mid);
    if (t) { best = t; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

async function button(label: string, maxW: number, h: number, fill: string, font: BannerDesign['font']): Promise<Art | null> {
  const t = await textBlock(label, maxW - 18, h - 6, readable(fill), Math.max(8, h * 0.5), font === 'pacifico' || font === 'lobster' ? 'inter' : font);
  if (!t) return null;
  const w = Math.min(r(maxW), t.w + Math.max(18, r(h * 0.9)));
  const img = await sharp(svg(w, h, `<rect width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>`)).composite([{ input: t.img, left: r((w - t.w) / 2), top: r((h - t.h) / 2) }]).png().toBuffer();
  return { img, w, h };
}

/** The sticker: a burst in a bright colour with a few words, such as NEW or 2 FOR 1. */
async function sticker(text: string, size: number, colour: string, font: BannerDesign['font']): Promise<Art | null> {
  if (!text || size < 30) return null;
  const fill = colour === '#ffd23f' ? '#be123c' : '#ffd23f';
  const c = size / 2, points = Array.from({ length: 28 }, (_, i) => { const a = (i * Math.PI) / 14, d = i % 2 ? c * 0.88 : c; return `${(c + d * Math.sin(a)).toFixed(1)},${(c - d * Math.cos(a)).toFixed(1)}`; }).join(' ');
  const t = await textBlock(text, size * 0.68, size * 0.56, readable(fill), size * 0.36, font === 'pacifico' ? 'inter' : font, 'centre');
  if (!t) return null;
  const img = await sharp(svg(size, size, `<polygon points="${points}" fill="${fill}"/>`)).composite([{ input: t.img, left: r((size - t.w) / 2), top: r((size - t.h) / 2) }]).png().toBuffer();
  return { img, w: size, h: size };
}

export type OwnGraphic = (id: number) => Promise<Buffer | null>;

/** An emoji, an icon on a round badge, or the owner's own picture (its see-through background kept). */
async function graphic(ref: string, size: number, accent: string, own: OwnGraphic): Promise<Art | null> {
  if (size < 14) return null;
  const [kind, id] = ref.split(':');
  const fit = { fit: 'contain' as const, background: { r: 0, g: 0, b: 0, alpha: 0 } };
  let img: Buffer;
  if (kind === 'icon') {
    img = await sharp(svg(size, size, `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${accent}"/><g transform="translate(${size * 0.22} ${size * 0.22}) scale(${(size * 0.56) / 24})" fill="none" stroke="${readable(accent)}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[id]}"/></g>`)).png().toBuffer();
  } else {
    const src = kind === 'emoji' ? await readFile(join(process.cwd(), 'public', 'banner', 'emoji', `${id}.svg`)) : await own(Number(id));
    if (!src) return null;
    img = await sharp(src, kind === 'emoji' ? { density: 144 } : {}).rotate().resize(size, size, fit).png().toBuffer();
  }
  return { img, w: size, h: size };
}

async function logoBadge(logo: Buffer | null, size: number): Promise<Art | null> {
  if (!logo || size < 18) return null;
  const inner = await sharp(logo).resize(size - 6, size - 6, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).png().toBuffer();
  return { img: await sharp({ create: { width: size, height: size, channels: 3, background: '#ffffff' } }).composite([{ input: inner, left: 3, top: 3 }]).png().toBuffer(), w: size, h: size };
}

interface Layout { photo: Box; over: string; words: Box; text: string; button: string; free: Box; strip: boolean }

/** Where everything goes. `over` is drawn above the photo; `free` is the part of the photo that stickers may use. */
function layoutFor(w: number, h: number, d: BannerDesign): Layout {
  const ratio = w / h, pad = Math.max(4, r(Math.min(w, h) * 0.06));
  const c = d.colour, on = readable(c);
  const rect = (b: Box, fill: string, rx = 0) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${rx}" fill="${fill}"/>`;
  const inside = (b: Box, p = pad): Box => ({ x: b.x + p, y: b.y + p, w: b.w - p * 2, h: b.h - p * 2 });
  const white = { text: INK, button: c };
  const colour = { text: on, button: on };
  const dark = { text: '#ffffff', button: c === INK ? '#ffffff' : c };

  if (ratio >= 3) {
    const pw = Math.min(r(h * 1.5), r(w * 0.34));
    const right = d.style === 'side' || d.style === 'clean';
    const photo = { x: right ? w - pw : 0, y: 0, w: pw, h };
    const panel = { x: right ? 0 : pw, y: 0, w: w - pw, h };
    const look = d.style === 'classic' ? dark : d.style === 'clean' || d.style === 'card' ? white : colour;
    const fill = look === dark ? INK : look === white ? '#ffffff' : c;
    const cut = r(h * 0.3);
    const over = d.style === 'slant' ? `<polygon points="${pw},0 ${w},0 ${w},${h} ${pw - cut},${h}" fill="${c}"/>` : rect(panel, fill)
      + (d.style === 'card' ? `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" fill="none" stroke="${c}" stroke-width="3"/>` : '');
    return { photo, over, words: inside(panel, d.style === 'card' ? pad + 2 : pad), ...look, free: photo, strip: true };
  }

  const tall = ratio <= 0.6;
  if (d.style === 'side' && !tall) {
    const pw = r(w * 0.46), photo = { x: w - pw, y: 0, w: pw, h }, panel = { x: 0, y: 0, w: w - pw, h };
    return { photo, over: rect(panel, c), words: inside(panel), ...colour, free: photo, strip: false };
  }
  if (d.style === 'classic' && !tall) {
    const band = r(h * 0.46);
    return { photo: { x: 0, y: 0, w, h }, strip: false, ...dark,
      over: `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.45" stop-color="#000" stop-opacity="0.65"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient></defs><rect y="${h - band}" width="${w}" height="${band}" fill="url(#g)"/>`,
      words: { x: pad, y: h - band + pad, w: w - pad * 2, h: band - pad * 2 }, free: { x: 0, y: 0, w, h: h - band } };
  }
  const ph = r(h * (tall ? 0.6 : 0.5));
  if (d.style === 'card') {
    const b = Math.max(4, r(Math.min(w, h) * 0.025)), card = { x: b * 2, y: ph, w: w - b * 4, h: h - ph - b * 2 };
    return { photo: { x: 0, y: 0, w, h }, strip: false, ...white, words: inside(card, r(pad * 0.7)), free: { x: b, y: b, w: w - b * 2, h: ph - b },
      over: rect(card, '#ffffff', Math.min(14, pad)) + `<rect x="${b / 2}" y="${b / 2}" width="${w - b}" height="${h - b}" fill="none" stroke="${c}" stroke-width="${b}"/>` };
  }
  const panel = { x: 0, y: ph, w, h: h - ph };
  if (d.style === 'slant') {
    const rise = r(Math.min(w, h) * 0.14);
    return { photo: { x: 0, y: 0, w, h: ph + 2 }, strip: false, ...colour, words: inside(panel), free: { x: 0, y: 0, w, h: ph - rise },
      over: `<polygon points="0,${ph} ${w},${ph - rise} ${w},${h} 0,${h}" fill="${c}"/>` };
  }
  const look = d.style === 'clean' ? white : d.style === 'bold' || d.style === 'side' ? colour : dark;
  return { photo: { x: 0, y: 0, w, h: ph }, strip: false, over: rect(panel, look === white ? '#ffffff' : look === colour ? c : INK), words: inside(panel), ...look, free: { x: 0, y: 0, w, h: ph } };
}

/** Everything on the banner except the photo and its panel, in place. */
async function place(w: number, h: number, l: Layout, d: BannerDesign, headline: string, cta: string, logo: Buffer | null, own: OwnGraphic): Promise<Layer[]> {
  const out: Layer[] = [];
  const gap = Math.max(4, r(Math.min(w, h) * 0.05)), b = l.words, f = l.free;
  const put = (a: Art | null, x: number, y: number, part?: Layer['part']) => { if (a) out.push({ ...a, x: r(x), y: r(y), part }); return a; };
  const accent = l.button;

  if (l.strip) {
    let x = b.x, right = b.x + b.w;
    if (h >= 80) put(await logoBadge(logo, r(h * 0.3)), f.x + gap, gap);
    if (h >= 80 && b.w < 300) {
      // A short, deep strip (320×100): the button goes under the words, with the sticker or emoji beside it.
      const btn = put(await button(cta, b.w * 0.74, r(h * 0.3), l.button, d.font), b.x, b.y + b.h - r(h * 0.3), 'button');
      const s2 = r(h * 0.34), left = b.w - (btn?.w ?? 0) - gap;
      if (left >= s2) put(d.graphics[0] ? await graphic(d.graphics[0], s2, accent, own) : await sticker(d.badge, r(Math.min(left, h * 0.42)), d.colour, d.font), b.x + (btn?.w ?? 0) + gap, b.y + b.h - s2, d.graphics[0] ? 'graphic' : 'badge');
      put(await textBlock(headline, b.w, b.h - (btn?.h ?? 0) - gap, l.text, h * 0.3, d.font), b.x, b.y);
      return out;
    }
    const btn = b.w > 200 ? await button(cta, b.w * 0.36, Math.min(36, r(h * (h < 70 ? 0.56 : 0.42))), l.button, d.font) : null;
    if (btn) { right -= btn.w; put(btn, right, (h - btn.h) / 2, 'button'); right -= gap; }
    const badge = h >= 80 ? await sticker(d.badge, r(h * 0.8), d.colour, d.font) : null;
    if (badge && right - x > badge.w * 2.6) { right -= badge.w; put(badge, right, (h - badge.h) / 2, 'badge'); right -= gap; }
    const g = d.graphics.length ? await graphic(d.graphics[0], r(h * (h < 70 ? 0.6 : 0.5)), accent, own) : null;
    if (g && right - x > g.w * 3.5) { put(g, x, (h - g.h) / 2, 'graphic'); x += g.w + gap; }
    const t = await textBlock(headline, right - x, h * 0.86, l.text, h * 0.36, d.font);
    put(t, x, t ? (h - t.h) / 2 : 0);
    return out;
  }

  const bh = Math.min(w / h <= 0.6 ? 44 : 34, r(h * 0.13));
  const btn = await button(cta, b.w * (d.graphics.length > 1 ? 0.76 : 1), bh, l.button, d.font);
  const t = await textBlock(headline, b.w, b.h - (btn ? btn.h + gap : 0), l.text, Math.min(w * 0.13, h * 0.13), d.font);
  const used = (t?.h ?? 0) + (btn ? btn.h + gap : 0);
  const top = b.y + Math.max(0, (b.h - used) / 2);
  put(t, b.x, top);
  if (btn) put(btn, b.x, top + used - btn.h, 'button');

  const side = Math.min(f.w, f.h);
  put(await logoBadge(logo, r(Math.min(w, h) * 0.16)), f.x + gap, f.y + gap);
  const badge = await sticker(d.badge, r(Math.min(side * 0.58, Math.min(w, h) * 0.34)), d.colour, d.font);
  put(badge, f.x + f.w - (badge?.w ?? 0) - gap, f.y + gap, 'badge');
  const size = r(Math.min(side * 0.4, Math.min(w, h) * 0.24));
  // With a sticker and a logo in a shallow photo there is no corner left: the emoji moves beside the button.
  const room = !badge || !logo || f.h >= Math.min(w, h) * 0.16 + size + gap * 2.5;
  const first = d.graphics[0] && room ? await graphic(d.graphics[0], size, accent, own) : null;
  const beside = room ? d.graphics[1] : d.graphics[1] ?? d.graphics[0];
  // The top right corner, or the bottom left of the photo when a sticker already has that corner.
  if (first) put(first, badge ? f.x + gap : f.x + f.w - size - gap, badge ? f.y + f.h - size - gap / 2 : f.y + gap, 'graphic');
  if (beside && btn) {
    const s2 = r(Math.min(bh * 1.15, b.w - btn.w - gap));
    put(await graphic(beside, s2, accent, own), b.x + btn.w + gap, top + used - btn.h / 2 - s2 / 2, 'graphic');
  }
  return out;
}

/** One layer at one moment of the movement. */
async function moved(l: Layer, d: BannerDesign, frame: number, moving: Layer['part'][]): Promise<Layer> {
  if (!moving.includes(l.part)) return l;
  const wave = Math.sin((frame / FRAMES) * Math.PI * 2), hop = Math.abs(Math.sin((frame / FRAMES) * Math.PI));
  if (d.effect === 'bounce') return { ...l, y: l.y - r(hop * Math.max(3, l.h * 0.14)) };
  if (d.effect === 'pulse') {
    const k = 1 + 0.08 * hop, w = r(l.w * k), h = r(l.h * k);
    return { ...l, img: await sharp(l.img).resize(w, h, { fit: 'fill' }).png().toBuffer(), w, h, x: l.x - r((w - l.w) / 2), y: l.y - r((h - l.h) / 2) };
  }
  if (d.effect === 'wiggle') {
    const img = await sharp(l.img).rotate(wave * 9, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const m = await sharp(img).metadata();
    return { ...l, img, w: m.width!, h: m.height!, x: l.x - r((m.width! - l.w) / 2), y: l.y - r((m.height! - l.h) / 2) };
  }
  // A light passing over the button, cut to the button's own shape.
  const x = (frame / (FRAMES - 1)) * (l.w + l.h * 2) - l.h, glow = svg(l.w, l.h, `<polygon points="${x},0 ${x + l.h * 0.7},0 ${x + l.h * 0.2},${l.h} ${x - l.h * 0.5},${l.h}" fill="${readable(d.colour) === INK || l.part !== 'button' ? '#fff' : '#ffd23f'}" fill-opacity="0.55"/>`);
  return { ...l, img: await sharp(l.img).composite([{ input: glow, blend: 'atop' }]).png().toBuffer() };
}

/** Puts layers on a picture, leaving off whatever would fall outside it. */
async function compose(base: Buffer, w: number, h: number, layers: Layer[]): Promise<Buffer> {
  const inputs = [];
  for (const l of layers) {
    const x = Math.max(0, l.x), y = Math.max(0, l.y), cw = Math.min(l.x + l.w, w) - x, ch = Math.min(l.y + l.h, h) - y;
    if (cw < 1 || ch < 1) continue;
    const whole = cw === l.w && ch === l.h;
    inputs.push({ input: whole ? l.img : await sharp(l.img).extract({ left: x - l.x, top: y - l.y, width: cw, height: ch }).png().toBuffer(), left: x, top: y });
  }
  return sharp(base).composite(inputs).png().toBuffer();
}

/** As small a JPEG as still looks clean, under the target where possible; null when even the smallest is over the limit. */
async function squeeze(raw: Buffer): Promise<Buffer | null> {
  let out: Buffer = raw;
  for (const q of [86, 78, 70, 62, 54, 46, 40]) {
    out = await sharp(raw).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= TARGET_BYTES) return out;
  }
  return out.length <= HARD_LIMIT ? out : null;
}

async function gif(frames: Buffer[]): Promise<Buffer | null> {
  for (const [colours, dither] of [[128, 0.5], [96, 0.2], [64, 0], [40, 0], [24, 0]] as const) {
    const out = await sharp(frames, { join: { animated: true } }).gif({ colours, dither, effort: 7, delay: frames.map(() => FRAME_MS), loop: LOOPS, interFrameMaxError: 4 }).toBuffer();
    if (out.length <= HARD_LIMIT) return out;
  }
  return null;
}

export interface RenderInput { photo: Buffer; size: string; headline: string; cta: string; design: BannerDesign; logo: Buffer | null; own?: OwnGraphic }

/** The still banner and, when a movement was chosen, the animated one (null if it cannot be made small enough). */
export async function renderBanner(o: RenderInput, want: { still?: boolean; animated?: boolean } = { still: true, animated: true }): Promise<{ still: Buffer | null; animated: Buffer | null }> {
  const [w, h] = o.size.split('x').map(Number), d = o.design;
  const l = layoutFor(w, h, d);
  // Each picture is turned the right way up before it is cut (phones store a turn beside the picture).
  const photo = await sharp(o.photo).rotate().resize(l.photo.w, l.photo.h, { fit: 'cover', position: d.focus === 'auto' ? (w / h <= 0.6 ? 'centre' : sharp.strategy.attention) : d.focus === 'middle' ? 'centre' : d.focus }).png().toBuffer();
  const base = await sharp({ create: { width: w, height: h, channels: 3, background: INK } }).composite([{ input: photo, left: l.photo.x, top: l.photo.y }, { input: svg(w, h, l.over), left: 0, top: 0 }]).png().toBuffer();
  const layers = await place(w, h, l, d, withoutEmoji(o.headline), withoutEmoji(o.cta), o.logo, o.own ?? (async () => null));
  const still = want.still ? await squeeze(await compose(base, w, h, layers)) : null;
  let animated: Buffer | null = null;
  if (want.animated && d.effect !== 'none') {
    const decoration = layers.some((x) => x.part === 'graphic' || x.part === 'badge');
    // Bounce and wiggle move the emoji and sticker; a size with no room for one moves the button instead.
    const moving: Layer['part'][] = (d.effect === 'bounce' || d.effect === 'wiggle') && decoration ? ['graphic', 'badge'] : ['button'];
    if (layers.some((x) => moving.includes(x.part))) {
      const fixed = await compose(base, w, h, layers.filter((x) => !moving.includes(x.part)));
      const frames = [];
      for (let i = 0; i < FRAMES; i++) frames.push(await compose(fixed, w, h, await Promise.all(layers.filter((x) => moving.includes(x.part)).map((x) => moved(x, d, i, moving)))));
      animated = await gif(frames);
    }
  }
  return { still, animated };
}

/** The example photo shown before the owner has a picture of their own (a made-up business). */
export const samplePhoto = () => readFile(join(process.cwd(), 'public', 'banner', 'sample.jpg'));
