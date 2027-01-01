'use client';
/** The few pieces that need the browser. */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/** Refreshes the page's server data every few seconds while a stage is being written. */
export function AutoRefresh({ every = 3000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), every);
    return () => clearInterval(t);
  }, [router, every]);
  return null;
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* Clipboard blocked: the text is still selectable on the page. */
        }
      }}
      className="shrink-0 rounded-lg bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:bg-line-strong"
    >
      {done ? 'Copied' : label}
    </button>
  );
}

type Recognition = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

/**
 * Voice answer: dictation into the answer box, using the browser's own speech recognition.
 * Shown only where the browser supports it (Chrome on Android does). The owner can correct the text before saving.
 */
export function DictateButton({ target }: { target: string }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  useEffect(() => {
    const w = window as any;
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);
  if (!supported) return null;
  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const w = window as any;
    const r: Recognition = new (w.SpeechRecognition || w.webkitSpeechRecognition)();
    r.lang = 'en-NG';
    r.interimResults = false;
    r.continuous = true;
    r.onresult = (e) => {
      const box = document.getElementById(target) as HTMLTextAreaElement | HTMLInputElement | null;
      if (!box) return;
      const said = Array.from(e.results as ArrayLike<any>).slice(e.resultIndex).map((x: any) => x[0].transcript).join(' ').trim();
      box.value = `${box.value}${box.value && !box.value.endsWith(' ') ? ' ' : ''}${said}`;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  };
  return (
    <button type="button" onClick={toggle} aria-pressed={listening}
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium ${listening ? 'border-bad/40 bg-bad-soft text-bad' : 'border-line bg-raised text-ink hover:border-line-strong'}`}>
      <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${listening ? 'animate-pulse bg-bad' : 'bg-brand'}`} />
      {listening ? 'Stop — I\'m done talking' : 'Answer by voice'}
    </button>
  );
}

/** Keeps the angle form honest: shows how many are chosen and only enables the button at exactly three. */
export function ChooseThree({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setCount(el.querySelectorAll('input[name="angle_id"]:checked').length);
    el.addEventListener('change', update);
    update();
    return () => el.removeEventListener('change', update);
  }, []);
  return (
    <div ref={ref}>
      {children}
      <div className="sticky bottom-20 mt-4 flex items-center justify-between gap-3 border-t border-line bg-page/95 py-3 backdrop-blur lg:bottom-0">
        <span className="text-sm text-muted">{count} of 3 chosen</span>
        <button type="submit" disabled={count !== 3}
          className="inline-flex items-center justify-center rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-on-ink hover:opacity-90 disabled:opacity-50">
          Use these three angles
        </button>
      </div>
    </div>
  );
}
