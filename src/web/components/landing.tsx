'use client';
/** The interactive parts of the landing page: the floating ad cards in the hero, and the sample package tabs. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { SAMPLE_GREETING, SAMPLE_HOOKS, SAMPLE_SHOTS, scriptToText, type HookTone } from '../sample.ts';

const mono = "'Geist Mono',monospace";
const display = "'Plus Jakarta Sans',sans-serif";

// ---- Toast -----------------------------------------------------------------

function useToast() {
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flash = (msg: string) => { clearTimeout(timer.current); setToast(msg); timer.current = setTimeout(() => setToast(''), 2600); };
  const copy = (text: string) => {
    const done = () => flash('Copied to clipboard');
    navigator.clipboard?.writeText(text).then(done, () => flash('Could not copy. Select the text instead.')) ?? flash('Could not copy. Select the text instead.');
  };
  const node = toast ? (
    <div role="status" className="fixed right-6 bottom-6 z-[60] flex items-center gap-2.5 rounded-2xl border border-line-strong bg-card/95 px-4 py-3 text-sm font-medium shadow-[0_20px_40px_rgba(0,0,0,0.5)]">
      <span className="animate-soft-pulse h-2 w-2 rounded-full bg-good" />
      <span>{toast}</span>
    </div>
  ) : null;
  return { copy, node };
}

// ---- Hero cards ------------------------------------------------------------

interface AdCard { key: string; pos: CSSProperties; w: number; h: number; rotate: number; radius: number; round?: boolean; inner: CSSProperties; body: ReactNode; label: string; preview: [tag: string, title: string, body: string] }

const tag = (text: string, style: CSSProperties) => <span style={{ width: 'fit-content', font: `800 9px ${mono}`, letterSpacing: '.06em', padding: '3px 6px', borderRadius: 4, ...style }}>{text}</span>;

const CARDS: AdCard[] = [
  { key: 'sneaker', label: 'sneaker ad', pos: { top: 120, left: '15%' }, w: 148, h: 148, rotate: -5, radius: 26, inner: { background: 'linear-gradient(135deg,#FCD34D,#FACC15 45%,#F97316)', color: '#09090B' },
    body: <>{tag('IG REELS', { background: '#09090B', color: '#FCD34D' })}<div><div style={{ font: `800 14px/1.1 ${display}` }}>LAGOS SNEAKER DROP</div><div style={{ font: '600 10px Geist,sans-serif', marginTop: 3, opacity: 0.8 }}>₦42k · Same-day dispatch</div></div></>,
    preview: ['LAGOS SNEAKER DROP · IG REELS', '“Stop paying ₦65k for sneakers that peel after two rainy days in Yaba.”', 'Comes with a 3-shot unboxing brief, the offer breakdown and a click-to-WhatsApp link.'] },
  { key: 'shawarma', label: 'shawarma ad', pos: { top: 80, left: '40%' }, w: 140, h: 140, rotate: 2, radius: 26, inner: { background: 'linear-gradient(160deg,#F97316,#C2410C 55%,#7F1D1D)', color: '#fff' },
    body: <>{tag('FOOD DEAL', { background: '#FCD34D', color: '#09090B' })}<div><div style={{ font: `800 15px/1.05 ${display}` }}>Weekend shawarma</div><div style={{ font: '600 10px Geist,sans-serif', marginTop: 4, color: '#FFEDD5' }}>₦4,500 · Delivered in 35 min</div></div></>,
    preview: ['WEEKEND SHAWARMA · WHATSAPP', '“Double-chicken shawarma and a chilled drink, at your door in 35 minutes.”', 'A local lunch and weekend promo with a pre-filled WhatsApp order message.'] },
  { key: 'skincare', label: 'skincare ad', pos: { top: 104, right: '15%' }, w: 148, h: 148, rotate: 4, radius: 26, inner: { background: '#F6EFE2', color: '#18181B' },
    body: <><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span style={{ font: `700 9px ${mono}`, color: '#E11D48' }}>GLOW SKIN NG</span><span style={{ font: '800 8px Geist,sans-serif', background: '#059669', color: '#fff', padding: '2px 5px', borderRadius: 4 }}>READY</span></div><div style={{ textAlign: 'center' }}><div style={{ font: `800 13px/1 ${display}` }}>FRESH BATCH</div><div style={{ font: `800 16px/1.15 ${display}`, color: '#E11D48' }}>VITAMIN C</div></div><div style={{ textAlign: 'center', font: '600 9px Geist,sans-serif', color: '#71717A' }}>10 hooks · 2 scripts</div></>,
    preview: ['GLOW SKIN NG · META & TIKTOK', '“If Lagos sun and borehole water don turn your face two colours, stop scrolling.”', '10 English and Pidgin hooks, a phone-shootable script and policy-safe ad copy.'] },
  { key: 'fitness', label: 'fitness ad', pos: { top: '44%', left: '4%' }, w: 132, h: 132, rotate: -3, radius: 24, inner: { background: '#A5B4FC', color: '#09090B' },
    body: <>{tag('LEKKI FITNESS', { background: '#09090B', color: '#fff', fontSize: 8 })}<div style={{ font: `800 12px/1.25 ${display}` }}>45-min express class, 6am</div><span style={{ font: '700 9px Geist,sans-serif', color: '#1E1B4B' }}>TikTok + IG script</span></>,
    preview: ['LEKKI FITNESS · TIKTOK & IG', '“No time for two-hour gym sessions? Try our 45-minute 6am express class.”', 'Written for busy professionals, with a 7-day trial pass offer.'] },
  { key: 'asoebi', label: 'bridal ad', pos: { bottom: 96, left: '11%' }, w: 164, h: 164, rotate: 3, radius: 28, inner: { background: '#EDE8DC', color: '#18181B' },
    body: <><span style={{ font: `700 9px ${mono}`, letterSpacing: '.06em', color: '#71717A' }}>BRIDAL &amp; FASHION</span><div><div style={{ font: 'italic 400 15px/1 Georgia,serif', color: '#E11D48' }}>Luxury lace</div><div style={{ font: `800 19px/1.05 ${display}`, letterSpacing: '-.02em', marginTop: 3 }}>BRIDAL ASO-EBI</div><div style={{ font: '600 10px Geist,sans-serif', color: '#047857', marginTop: 5 }}>Nationwide delivery</div></div><div style={{ height: 5, borderRadius: 9, background: '#D4D4D8', overflow: 'hidden' }}><div style={{ width: '80%', height: '100%', background: '#F43F5E' }} /></div></>,
    preview: ['BRIDAL ASO-EBI · IG & FACEBOOK', '“Hand-beaded bridal lace, delivered nationwide before your tailor’s deadline.”', 'A high-trust showcase script, swatch video shot list and a DM closing guide.'] },
  { key: 'shotlist', label: 'shot list', pos: { top: '42%', right: '4%' }, w: 132, h: 132, rotate: 5, radius: 24, inner: { background: 'linear-gradient(135deg,#064E3B,#09090B)', border: '1px solid rgba(16,185,129,.3)', color: '#fff' },
    body: <><span style={{ font: `600 8px ${mono}`, letterSpacing: '.08em', color: '#34D399' }}>SHOT LIST</span><div style={{ font: `700 11px/1.3 ${display}` }}>0:00–0:03 Window-light product reveal</div><span style={{ font: '400 9px Geist,sans-serif', color: '#A1A1AA' }}>Shoot on your phone</span></>,
    preview: ['PHONE-SHOOTABLE SHOT LIST', '0:00–0:03 Window-light close-up, then a texture proof', 'Timing and framing you can film on any smartphone in 15 minutes.'] },
  { key: 'whatsapp', label: 'WhatsApp ad', pos: { bottom: 112, right: '17%' }, w: 132, h: 132, rotate: -4, radius: 24, inner: { background: 'linear-gradient(45deg,#C026D3,#EC4899 50%,#FBBF24)', color: '#fff' },
    body: <>{tag('WHATSAPP AD', { background: 'rgba(0,0,0,.3)', fontSize: 8 })}<div style={{ font: `800 14px/1.15 ${display}` }}>Click-to-chat orders</div><span style={{ font: '600 9px Geist,sans-serif' }}>No website needed</span></>,
    preview: ['CLICK-TO-WHATSAPP', 'Know which ad brought every WhatsApp message', 'Pre-filled greetings show you exactly which hook is converting. No website needed.'] },
  { key: 'ownership', label: 'account ownership', pos: { bottom: 32, right: '7%' }, w: 148, h: 148, rotate: 3, radius: 26, inner: { background: 'linear-gradient(135deg,#67E8F9,#BAE6FD 50%,#FDE68A)', color: '#09090B' },
    body: <>{tag('100% YOURS', { background: '#09090B', color: '#fff' })}<div style={{ font: `800 15px/1.1 ${display}` }}>OWN YOUR AD ACCOUNT</div><span style={{ font: '700 9px Geist,sans-serif', color: '#3F3F46' }}>Pay Meta direct · 0% cut</span></>,
    preview: ['100% ACCOUNT OWNERSHIP', 'Run ads from your own Meta ad account', 'Guided setup in your business name. You pay Meta directly, with no middleman fees.'] },
  { key: 'jollof', label: 'catering ad', pos: { top: '30%', left: '24%' }, w: 136, h: 136, rotate: -6, radius: 24, inner: { background: '#FEF3C7', color: '#7C2D12' },
    body: <><span style={{ font: `700 8px ${mono}`, letterSpacing: '.06em' }}>EVENTS · CATERING</span><div style={{ font: `800 16px/1.05 ${display}` }}>Party jollof for 100</div><span style={{ font: '600 9px Geist,sans-serif', color: '#B45309' }}>Facebook lead form</span></>,
    preview: ['EVENTS CATERING · FACEBOOK', '“Owambe this weekend? Party jollof for 100 guests, smoky and on time.”', 'A lead-form campaign with menu tiers and a follow-up WhatsApp script.'] },
  { key: 'pidgin', label: 'Pidgin hook', pos: { top: '22%', right: '28%' }, w: 180, h: 112, rotate: 3, radius: 24, inner: { background: '#09090B', border: '1px solid rgba(236,72,153,.35)', color: '#fff' },
    body: <><span style={{ font: `700 8px ${mono}`, letterSpacing: '.08em', color: '#F472B6' }}>HOOK · PIDGIN · 8.6</span><div style={{ font: `600 12px/1.3 ${display}` }}>“Abeg no buy another phone until you see this.”</div></>,
    preview: ['HOOK · NIGERIAN PIDGIN', '“Abeg no buy another phone until you see this.”', 'Scored 8.6 by the critic. Written for a Computer Village gadget seller.'] },
  { key: 'realestate', label: 'real estate ad', pos: { bottom: '22%', left: '30%' }, w: 148, h: 120, rotate: -2, radius: 24, inner: { background: 'linear-gradient(160deg,#1E3A8A,#0F172A)', color: '#fff' },
    body: <><span style={{ font: `700 8px ${mono}`, letterSpacing: '.06em', color: '#93C5FD' }}>ABUJA · REAL ESTATE</span><div><div style={{ font: `800 14px/1.1 ${display}` }}>2-bed in Gwarinpa</div><div style={{ font: '600 9px Geist,sans-serif', color: '#BFDBFE', marginTop: 3 }}>Book an inspection</div></div></>,
    preview: ['REAL ESTATE · ABUJA', '“2-bedroom in Gwarinpa. See it this Saturday, pay nothing to view.”', 'An inspection-booking ad with a short walkthrough video brief.'] },
  { key: 'salon', label: 'salon ad', pos: { bottom: '18%', right: '32%' }, w: 124, h: 124, rotate: 0, radius: 999, round: true, inner: { background: 'radial-gradient(circle at 35% 30%,#F9A8D4,#DB2777 70%)', color: '#fff', alignItems: 'center', justifyContent: 'center', gap: 3, textAlign: 'center' },
    body: <><span style={{ font: `700 8px ${mono}`, letterSpacing: '.06em' }}>SALON · IKEJA</span><span style={{ font: `800 13px/1.05 ${display}` }}>Knotless braids<br />₦25k</span></>,
    preview: ['HAIR SALON · IKEJA', '“Knotless braids in 4 hours. Book before Friday, get a free wash.”', 'A local-radius Instagram ad with a DM booking flow.'] },
  { key: 'metric', label: 'results', pos: { top: '62%', left: '46%' }, w: 156, h: 96, rotate: -3, radius: 22, inner: { background: '#F4F4F5', color: '#09090B', padding: '10px 12px' },
    body: <><span style={{ font: `600 8px ${mono}`, letterSpacing: '.06em', color: '#71717A' }}>WHATSAPP CHATS · WEEK 1</span><div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}><span style={{ font: `800 24px ${display}`, letterSpacing: '-.03em' }}>142</span><span style={{ font: '700 10px Geist,sans-serif', color: '#059669' }}>▲ 38%</span></div></>,
    preview: ['RESULTS TRACKING · EXAMPLE', '142 WhatsApp chats in the first week', 'An illustration: pre-filled greetings show you which ad each chat came from.'] },
];

const STRIP: [key: string, label: string, title: string, bg: string, ink: string][] = [
  ['sneaker', 'IG REELS', 'Lagos sneaker drop', 'linear-gradient(135deg,#FCD34D,#F97316)', '#09090B'],
  ['skincare', 'GLOW SKIN NG', 'Fresh Vitamin C', '#F6EFE2', '#18181B'],
  ['whatsapp', 'WHATSAPP AD', 'Click-to-chat orders', 'linear-gradient(45deg,#C026D3,#FBBF24)', '#fff'],
  ['shawarma', 'FOOD DEAL', 'Weekend shawarma', 'linear-gradient(180deg,#EA580C,#B91C1C)', '#fff'],
  ['asoebi', 'FASHION', 'Bridal aso-ebi', '#EDE8DC', '#18181B'],
];

interface Body { el: HTMLElement; x: number; y: number; w: number; h: number; rad: number; vx: number; vy: number; hover: boolean; depth?: number; scale?: number }

/** Drifting cards that bump into each other and fade behind the headline. Desktop only; still for reduced motion. */
function useFloatingCards(field: React.RefObject<HTMLDivElement | null>, content: React.RefObject<HTMLDivElement | null>, speed = 30) {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let bodies: Body[] | null = null;
    let last = 0;
    let raf = 0;
    const onResize = () => { bodies = null; };
    window.addEventListener('resize', onResize);
    const init = (f: HTMLElement) => {
      const fr = f.getBoundingClientRect();
      bodies = [...f.querySelectorAll<HTMLElement>('[data-cr-card]')].map((el) => {
        const r = el.getBoundingClientRect();
        const a = Math.random() * Math.PI * 2;
        Object.assign(el.style, { top: '0px', left: '0px', right: 'auto', bottom: 'auto' });
        const b: Body = { el, x: r.left - fr.left, y: r.top - fr.top, w: r.width, h: r.height, rad: Math.max(r.width, r.height) / 2 + 6, vx: Math.cos(a), vy: Math.sin(a), hover: false };
        el.onpointerenter = () => { b.hover = true; };
        el.onpointerleave = () => { b.hover = false; };
        return b;
      });
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const f = field.current;
      if (!f || f.clientWidth === 0) { bodies = null; last = now; return; }
      if (!bodies) init(f);
      const B = bodies!;
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
      const W = f.clientWidth, H = f.clientHeight, top = 72;
      const fr = f.getBoundingClientRect();
      const c = content.current?.getBoundingClientRect();
      const ob = c && { l: c.left - fr.left - 24, t: c.top - fr.top - 24, r: c.right - fr.left + 24, b: c.bottom - fr.top + 24 };
      for (const b of B) {
        const sp = Math.hypot(b.vx, b.vy) || 1, target = b.hover ? 0 : speed;
        const k = 1 + (target / sp - 1) * Math.min(1, dt * 1.5);
        b.vx *= k; b.vy *= k; b.x += b.vx * dt; b.y += b.vy * dt;
      }
      for (let i = 0; i < B.length; i++) for (let j = i + 1; j < B.length; j++) {
        const a = B[i], b = B[j];
        const dx = (b.x + b.w / 2) - (a.x + a.w / 2), dy = (b.y + b.h / 2) - (a.y + a.h / 2);
        const d = Math.hypot(dx, dy) || 0.01, min = a.rad + b.rad;
        if (d < min + 40) {
          const nx = dx / d, ny = dy / d, push = (min + 40 - d) * 0.6 * dt;
          a.vx -= nx * push; a.vy -= ny * push; b.vx += nx * push; b.vy += ny * push;
        }
        if (d < min) {
          const nx = dx / d, ny = dy / d, o = (min - d) / 2;
          a.x -= nx * o; a.y -= ny * o; b.x += nx * o; b.y += ny * o;
          const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (rel < 0) { a.vx += rel * nx; a.vy += rel * ny; b.vx -= rel * nx; b.vy -= rel * ny; }
        }
      }
      for (const b of B) {
        if (ob) {
          const ox = Math.max(0, Math.min(b.x + b.w, ob.r) - Math.max(b.x, ob.l)), oy = Math.max(0, Math.min(b.y + b.h, ob.b) - Math.max(b.y, ob.t));
          const t = Math.min(1, ((ox * oy) / (b.w * b.h)) * 1.6);
          b.depth = (b.depth ?? t) + (t - (b.depth ?? t)) * Math.min(1, dt * 4);
          b.el.style.opacity = (1 - b.depth * 0.6).toFixed(3);
          b.el.style.filter = b.depth > 0.01 ? `blur(${(b.depth * 3).toFixed(2)}px)` : '';
          b.scale = 1 - b.depth * 0.12;
        }
        if (b.x < 0) { b.x = 0; b.vx = Math.abs(b.vx); }
        if (b.x > W - b.w) { b.x = W - b.w; b.vx = -Math.abs(b.vx); }
        if (b.y < top) { b.y = top; b.vy = Math.abs(b.vy); }
        if (b.y > H - b.h) { b.y = H - b.h; b.vy = -Math.abs(b.vy); }
        b.el.style.transform = `translate3d(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px,0) scale(${(b.scale ?? 1).toFixed(3)})`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };
  }, [field, content, speed]);
}

/** The hero: floating example cards on wide screens, a swipeable strip on phones, and a preview of the tapped card. */
export function HeroCards({ children }: { children: ReactNode }) {
  const field = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useFloatingCards(field, content);
  const preview = CARDS.find((c) => c.key === picked)?.preview;
  return (
    <>
      <div ref={field} className="absolute inset-0 hidden lg:block">
        {CARDS.map((c) => (
          <div key={c.key} data-cr-card="1" style={{ position: 'absolute', willChange: 'transform', ...c.pos }}>
            <button type="button" onClick={() => setPicked(c.key)} aria-label={`Preview ${c.label}`}
              className="block cursor-pointer border border-white/12 text-left shadow-[0_24px_50px_-12px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:border-rose/60"
              style={{ width: c.w, height: c.h, padding: c.round ? 7 : 8, borderRadius: c.radius, transform: `rotate(${c.rotate}deg)`, background: 'rgba(34,34,38,.72)' }}>
              <div style={{ height: '100%', boxSizing: 'border-box', borderRadius: c.round ? 999 : c.radius - 7, padding: 12, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', ...c.inner }}>{c.body}</div>
            </button>
          </div>
        ))}
      </div>

      <div ref={content} className="relative z-[2] flex w-full max-w-[680px] min-w-0 flex-col items-center px-5 text-center">
        {children}
        {preview && (
          <div className="mt-6 w-full max-w-[440px] rounded-[18px] border border-brand/35 bg-card/90 px-[18px] py-4 text-left backdrop-blur-md">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[10px] font-semibold tracking-[0.08em] text-brand-light">{preview[0]}</span>
              <button type="button" onClick={() => setPicked(null)} aria-label="Close preview" className="text-[13px] text-faint hover:text-white">✕</button>
            </div>
            <div className="mt-1.5 text-[15px] leading-snug font-semibold text-white">{preview[1]}</div>
            <div className="mt-1.5 text-[13px] leading-relaxed text-muted">{preview[2]}</div>
          </div>
        )}
        <div className="mt-11 w-full lg:hidden">
          <div className="mb-3 font-mono text-[11px] tracking-[0.1em] text-faint">TAP A CARD TO PREVIEW</div>
          <div className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-2.5">
            {STRIP.map(([key, label, title, bg, ink]) => (
              <button type="button" key={key} onClick={() => setPicked(key)} className="h-[136px] w-[136px] flex-none snap-center rounded-[20px] border border-white/12 bg-[rgba(34,34,38,.72)] p-1.5 text-left">
                <div className="flex h-full flex-col justify-between rounded-[14px] p-2.5" style={{ background: bg, color: ink }}>
                  <span style={{ font: `700 8px ${mono}`, letterSpacing: '.06em' }}>{label}</span>
                  <span style={{ font: `800 13px/1.15 ${display}` }}>{title}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

// ---- Sample package ---------------------------------------------------------

const TONES: Record<HookTone, [bg: string, fg: string, line: string]> = {
  pink: ['rgba(236,72,153,.15)', '#F9A8D4', 'rgba(236,72,153,.2)'],
  sky: ['rgba(14,165,233,.15)', '#7DD3FC', 'rgba(14,165,233,.2)'],
  orange: ['rgba(249,115,22,.15)', '#FDBA74', 'rgba(249,115,22,.2)'],
  green: ['rgba(16,185,129,.15)', '#6EE7B7', 'rgba(16,185,129,.2)'],
};

export function SamplePackage({ appName }: { appName: string }) {
  const [tab, setTab] = useState<'hooks' | 'script' | 'tracking'>('hooks');
  const [lang, setLang] = useState<'all' | 'pidgin' | 'english'>('all');
  const { copy, node } = useToast();
  const hooks = SAMPLE_HOOKS.filter((h) => lang === 'all' || h.lang === lang);
  const small = 'rounded-[9px] bg-raised px-3 py-1.5 text-xs font-medium text-white hover:bg-line-strong';
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 overflow-x-auto p-0.5">
          {([['hooks', 'Hooks'], ['script', 'Video script & shot list'], ['tracking', 'WhatsApp tracking']] as const).map(([k, label]) => (
            <button type="button" key={k} onClick={() => setTab(k)}
              className={`flex-none rounded-full border px-4 py-2 text-[13px] font-semibold whitespace-nowrap ${tab === k ? 'border-white bg-white text-zinc-950' : 'border-line bg-card text-muted hover:text-white'}`}>{label}</button>
          ))}
        </div>
        {tab === 'hooks' && (
          <div className="flex gap-0.5 rounded-full border border-line bg-card p-[3px]">
            {([['all', 'All'], ['pidgin', 'Pidgin'], ['english', 'English']] as const).map(([k, label]) => (
              <button type="button" key={k} onClick={() => setLang(k)} className={`rounded-full px-3 py-1.5 text-xs font-medium ${lang === k ? 'bg-raised text-white' : 'text-muted hover:text-white'}`}>{label}</button>
            ))}
          </div>
        )}
      </div>

      {tab === 'hooks' && (
        <div className="grid gap-4 sm:grid-cols-2">
          {hooks.map((h) => {
            const [bg, fg, line] = TONES[h.tone];
            return (
              <div key={h.text} className="flex flex-col justify-between gap-[18px] rounded-[20px] border border-line bg-card p-[22px] hover:border-line-strong">
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                    <span className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold" style={{ background: bg, color: fg, borderColor: line }}>{h.style}</span>
                    <span className="text-xs text-muted">{h.where}</span>
                  </div>
                  <p className="font-display text-[17px] leading-snug font-semibold text-pretty text-white">“{h.text}”</p>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-line/80 pt-3.5">
                  <span className="text-xs text-faint">Angle: {h.angle}</span>
                  <button type="button" onClick={() => copy(h.text)} className={small}>Copy hook</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'script' && (
        <div className="rounded-3xl border border-line bg-card p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
            <div>
              <h3 className="text-[19px] font-bold text-white">25-second vertical video</h3>
              <p className="mt-1 text-[13px] text-muted">Shoot it on your phone in 15 minutes, or hand it to a creator.</p>
            </div>
            <button type="button" onClick={() => copy(scriptToText(SAMPLE_SHOTS))} className="rounded-xl bg-raised px-4 py-2 text-[13px] font-semibold text-white hover:bg-line-strong">Copy script</button>
          </div>
          <div className="mt-5 flex flex-col gap-3">
            {SAMPLE_SHOTS.map((r) => (
              <div key={r.time} className="flex flex-wrap gap-x-6 gap-y-3 rounded-2xl border border-line bg-paper p-[18px]">
                <div className="flex-[0_0_96px] font-mono text-xs font-semibold" style={{ color: r.color }}>{r.time}</div>
                <div className="flex-[1_1_220px] text-[13px] leading-relaxed text-muted"><div className="mb-1 font-semibold text-zinc-200">{r.shot}</div>{r.direction}</div>
                <div className="flex-[1.4_1_260px] text-[15px] leading-normal text-white">“{r.line}”</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'tracking' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-[22px] border border-good/30 bg-card p-[26px]">
            <div className="font-mono text-[11px] font-semibold tracking-[0.08em] text-good">NO WEBSITE NEEDED</div>
            <h4 className="mt-2 font-display text-[19px] font-bold text-white">Click-to-WhatsApp setup</h4>
            <ol className="mt-[18px] flex flex-col gap-3 text-sm leading-relaxed text-zinc-300">
              <li className="flex gap-2.5"><span className="font-bold text-good">1.</span><span>Link your WhatsApp Business number to your Facebook Page.</span></li>
              <li className="flex gap-2.5"><span className="font-bold text-good">2.</span><span>Choose <strong className="text-white">Engagement → Messaging apps</strong> when you create the ad.</span></li>
              <li className="flex gap-2.5"><span className="font-bold text-good">3.</span><span>Use a pre-filled greeting so you know which ad brought each buyer:</span></li>
            </ol>
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-3">
              <code className="font-mono text-[13px] leading-snug text-pink-300">“{SAMPLE_GREETING}”</code>
              <button type="button" onClick={() => copy(SAMPLE_GREETING)} className={`flex-none ${small}`}>Copy</button>
            </div>
          </div>
          <div className="flex flex-col gap-[18px] rounded-[22px] border border-line bg-card p-[26px]">
            <div>
              <div className="font-mono text-[11px] font-semibold tracking-[0.08em] text-brand-light">YOUR AD ACCOUNT</div>
              <h4 className="mt-2 font-display text-[19px] font-bold text-white">Guided account and billing setup</h4>
              <p className="mt-2.5 text-sm leading-relaxed text-pretty text-muted">Set up a Meta ad account in your own business name, with clear guidance on Naira vs dollar card billing. You pay Meta directly, with no middleman markup.</p>
            </div>
            <div className="mt-auto flex flex-col gap-2">
              <div className="flex justify-between rounded-xl border border-line bg-paper px-3.5 py-3 text-[13px]"><span className="text-muted">Account owner</span><span className="font-medium text-white">You</span></div>
              <div className="flex justify-between rounded-xl border border-line bg-paper px-3.5 py-3 text-[13px]"><span className="text-muted">{appName}’s cut of ad spend</span><span className="font-medium text-good">₦0</span></div>
            </div>
          </div>
        </div>
      )}
      {node}
    </>
  );
}
