'use client';
/**
 * Designing a banner: pick an example, then the colour, font, emojis, sticker and movement, and see the real banner with
 * your own words at once. The pictures come from /api/web-banners/preview, which draws them exactly as the finished ones.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BADGE_LENGTH, COLOURS, EFFECTS, EMOJIS, FOCUS, FONTS, ICONS, MAX_GRAPHICS, STYLES, type BannerDesign } from '../../services/media/design.ts';
import { Button, Spinner } from './button.tsx';
import { buttonClass } from './button-class.ts';
import { Field, inputClass } from './ui.tsx';
import { smaller } from './upload.tsx';

export interface PhotoChoice { value: string; label: string; src: string }
interface Props { briefId: number; headlines: string[]; ctas: string[]; photos: PhotoChoice[]; own: { id: number; name: string | null }[]; initial: BannerDesign; sizes: string[]; action: (form: FormData) => Promise<void>; removeGraphic: (id: number) => Promise<void> }

const chip = (on: boolean) => `cursor-pointer rounded-xl border p-1.5 text-center text-xs transition hover:border-ink hover:bg-raised ${on ? 'border-ink bg-raised font-semibold text-ink ring-1 ring-ink' : 'border-line text-muted'}`;
const SIZE_NAME: Record<string, string> = { '300x250': 'Square', '320x50': 'Phone strip', '320x100': 'Large phone strip', '728x90': 'Computer strip', '300x600': 'Tall' };

/** One banner picture; keeps the last one on screen, dimmed, while the next is drawn. */
function Preview({ src, alt, width, className = '' }: { src: string; alt: string; width?: number; className?: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const img = new Image();
    img.onload = () => { if (current) { setShown(src); setFailed(false); } };
    img.onerror = () => { if (current) setFailed(true); };
    img.src = src;
    return () => { current = false; };
  }, [src]);
  const waiting = shown !== src && !failed;
  return (
    <span className={`relative flex items-center justify-center overflow-hidden rounded-lg bg-raised ${className}`} aria-busy={waiting}>
      {shown && <img src={shown} alt={alt} style={width ? { width } : undefined} className={`h-auto max-w-full ${width ? '' : 'w-full'} ${waiting ? 'opacity-50' : ''}`} />}
      {waiting && <span className={shown ? 'absolute' : 'py-8'}><Spinner className="h-5 w-5" /></span>}
      {failed && !shown && <span className="p-3 text-xs text-muted">No preview just now. Your banner can still be made.</span>}
    </span>
  );
}

export function BannerDesigner({ briefId, headlines, ctas, photos, own, initial, sizes, action, removeGraphic }: Props) {
  const router = useRouter();
  const [d, setD] = useState<BannerDesign>(initial);
  const [headline, setHeadline] = useState(headlines[0] ?? '');
  const [cta, setCta] = useState(ctas[0] ?? 'Chat on WhatsApp');
  const [photo, setPhoto] = useState(photos[0]?.value ?? '');
  const [size, setSize] = useState(sizes[0]);
  const [settled, setSettled] = useState({ headline, cta });
  const [upload, setUpload] = useState<{ busy?: boolean; error?: string }>({});
  const picker = useRef<HTMLInputElement>(null);
  // Wait until the typing stops before drawing again.
  useEffect(() => { const t = setTimeout(() => setSettled({ headline, cta }), 500); return () => clearTimeout(t); }, [headline, cta]);

  const set = (change: Partial<BannerDesign>) => setD((x) => ({ ...x, ...change }));
  const toggle = (g: string) => setD((x) => ({ ...x, graphics: x.graphics.includes(g) ? x.graphics.filter((y) => y !== g) : [...x.graphics, g].slice(-MAX_GRAPHICS) }));
  const url = (design: BannerDesign, s: string) => `/api/web-banners/preview?${new URLSearchParams({ size: s, headline: settled.headline, cta: settled.cta, photo, design: JSON.stringify(design) })}`;

  const addOwn = async (file: File | undefined) => {
    if (!file) return;
    setUpload({ busy: true });
    try {
      const f = new FormData();
      f.set('kind', 'graphic'); f.set('files', await smaller(file));
      const res = await fetch('/api/creative/assets', { method: 'POST', body: f, headers: { accept: 'application/json' } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? (res.status === 413 ? 'That picture is too large. Try a smaller one.' : 'Could not save the picture. Please try again.'));
      toggle(`own:${body.id}`);
      setUpload({});
      router.refresh();
    } catch (err) { setUpload({ error: err instanceof Error ? err.message : 'Could not save the picture.' }); }
    if (picker.current) picker.current.value = '';
  };

  return (
    <form action={action} className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <input type="hidden" name="brief_id" value={briefId} />
      {(['style', 'colour', 'font', 'effect', 'focus'] as const).map((k) => <input key={k} type="hidden" name={k} value={d[k]} />)}
      {d.graphics.map((g) => <input key={g} type="hidden" name="graphics" value={g} />)}

      <div className="order-2 min-w-0 space-y-6 lg:order-1">
        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">1. Choose a look</legend>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {(Object.keys(STYLES) as (keyof typeof STYLES)[]).map((k) => (
              <button type="button" key={k} aria-pressed={d.style === k} onClick={() => set({ style: k })} className={chip(d.style === k)}>
                <Preview src={url({ ...d, style: k, effect: 'none' }, '300x250')} alt="" className="aspect-[6/5]" />
                <span className="mt-1.5 block text-ink">{STYLES[k].label}</span><span className="block text-[11px] text-muted">{STYLES[k].about}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="2. Headline on the banner" hint="Short is best: people read it in two seconds.">
            <input name="headline" required minLength={3} maxLength={90} list="banner-headlines" value={headline} onChange={(e) => setHeadline(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Words on the button" hint="Say what happens when they tap.">
            <input name="cta" required minLength={2} maxLength={24} list="banner-ctas" value={cta} onChange={(e) => setCta(e.target.value)} className={inputClass} />
          </Field>
          <datalist id="banner-headlines">{headlines.map((h) => <option key={h} value={h} />)}</datalist>
          <datalist id="banner-ctas">{ctas.map((h) => <option key={h} value={h} />)}</datalist>
        </div>

        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">3. Font</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(FONTS) as (keyof typeof FONTS)[]).map((k) => (
              <button type="button" key={k} aria-pressed={d.font === k} onClick={() => set({ font: k })} className={chip(d.font === k)}>
                <img src={`/banner/fonts/${k}.png`} alt="" className="mx-auto h-8 w-auto rounded bg-[#fff] px-1" /><span className="mt-1 block">{FONTS[k].label}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">4. Colour</legend>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {COLOURS.map((c) => <button type="button" key={c} aria-label={`Colour ${c}`} aria-pressed={d.colour === c} onClick={() => set({ colour: c })} style={{ background: c }} className={`h-9 w-9 cursor-pointer rounded-full border-2 border-card transition hover:scale-110 ${d.colour === c ? 'ring-2 ring-ink' : 'ring-1 ring-line-strong'}`} />)}
            <label className="ml-1 flex items-center gap-2 text-sm text-muted hover:text-ink">Your brand colour<input type="color" value={d.colour} onChange={(e) => set({ colour: e.target.value })} className="h-9 w-11 rounded border border-line bg-card" /></label>
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">5. Emojis, icons and your own pictures</legend>
          <p className="mt-0.5 text-sm text-muted">Up to {MAX_GRAPHICS}. Tap one again to take it off. The smallest banners only have room for the first.</p>
          <div className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-line p-2">
            {EMOJIS.map((e) => <button type="button" key={e} title={e.replaceAll('_', ' ')} aria-label={e.replaceAll('_', ' ')} aria-pressed={d.graphics.includes(`emoji:${e}`)} onClick={() => toggle(`emoji:${e}`)} className={chip(d.graphics.includes(`emoji:${e}`))}><img src={`/banner/emoji/${e}.svg`} alt="" loading="lazy" className="h-7 w-7" /></button>)}
            {Object.entries(ICONS).map(([k, path]) => (
              <button type="button" key={k} title={`${k} icon`} aria-label={`${k} icon`} aria-pressed={d.graphics.includes(`icon:${k}`)} onClick={() => toggle(`icon:${k}`)} className={chip(d.graphics.includes(`icon:${k}`))}>
                <svg viewBox="0 0 24 24" className="h-7 w-7 p-0.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={path} /></svg>
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {own.map((a) => (
              <span key={a.id} className="relative">
                <button type="button" aria-label={a.name ?? 'Your picture'} aria-pressed={d.graphics.includes(`own:${a.id}`)} onClick={() => toggle(`own:${a.id}`)} className={chip(d.graphics.includes(`own:${a.id}`))}><img src={`/api/creative/assets/${a.id}`} alt="" className="h-10 w-10 object-contain" /></button>
                <button type="button" aria-label={`Delete ${a.name ?? 'your picture'}`} onClick={async () => { set({ graphics: d.graphics.filter((g) => g !== `own:${a.id}`) }); await removeGraphic(a.id); router.refresh(); }} className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full border border-line bg-card text-xs leading-none text-muted hover:border-bad hover:text-bad">×</button>
              </span>
            ))}
            <label className={`${buttonClass.secondary} ${upload.busy ? 'pointer-events-none opacity-60' : ''}`}>{upload.busy ? <><Spinner />Adding…</> : 'Add your own picture'}
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => addOwn(e.target.files?.[0])} /></label>
            <span className="text-xs text-muted">A PNG with a see-through background looks best.</span>
          </div>
          {upload.error && <p role="alert" className="mt-2 text-sm text-bad">{upload.error}</p>}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="6. Sticker (optional)" hint="A few letters in a bright burst. Only promise what is true.">
            <input name="badge" maxLength={BADGE_LENGTH} placeholder="NEW IN" value={d.badge} onChange={(e) => set({ badge: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Which part of the photo to keep" hint="Wide banners cut the top and bottom off.">
            <select value={d.focus} onChange={(e) => set({ focus: e.target.value as BannerDesign['focus'] })} className={inputClass}>{Object.entries(FOCUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
        </div>

        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">7. Movement</legend>
          <p className="mt-0.5 text-sm text-muted">You always get still banners too, for websites that do not take moving ones.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(EFFECTS) as (keyof typeof EFFECTS)[]).map((k) => <button type="button" key={k} title={EFFECTS[k].about} aria-pressed={d.effect === k} onClick={() => set({ effect: k })} className={`${chip(d.effect === k)} px-3.5 py-2`}>{EFFECTS[k].label}</button>)}
          </div>
          <p className="mt-1.5 text-xs text-muted">{EFFECTS[d.effect].about}.</p>
        </fieldset>

        <fieldset>
          <legend className="text-[13px] font-semibold text-ink">8. Photo</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {photos.map((p) => (
              <label key={p.value} className={`${chip(photo === p.value)} w-24`}>
                <input type="radio" name="photo" value={p.value} checked={photo === p.value} onChange={() => setPhoto(p.value)} className="sr-only" />
                <img src={p.src} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover" /><span className="mt-1 block">{p.label}</span>
              </label>
            ))}
          </div>
          {!photo && <p className="mt-1.5 text-xs text-muted">The preview uses an example photo. Craft makes yours from your product pictures, which uses some of your AI allowance. The other choices do not.</p>}
        </fieldset>
      </div>

      <div className="order-1 min-w-0 lg:order-2">
        <div className="space-y-3 rounded-2xl border border-line bg-paper p-4 lg:sticky lg:top-6">
          <div className="text-[13px] font-semibold text-ink">Your banner</div>
          <div className="flex min-h-[250px] items-center justify-center"><Preview src={url(d, size)} alt={`Preview: ${settled.headline}`} width={Math.min(Number(size.split('x')[0]), 306)} /></div>
          <div className="flex flex-wrap gap-1.5">{sizes.map((s) => <button type="button" key={s} title={s} aria-pressed={size === s} onClick={() => setSize(s)} className={`${chip(size === s)} px-2.5`}>{SIZE_NAME[s] ?? s}</button>)}</div>
          <Button type="submit" busy="Sending…" className="w-full">Make my banners</Button>
          <p className="text-xs text-muted">Makes all {sizes.length} sizes at once{d.effect === 'none' ? '' : ', still and moving'}.</p>
        </div>
      </div>
    </form>
  );
}
