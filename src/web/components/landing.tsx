'use client';
/** The interactive part of the home page: the sample package and its copy buttons. */
import { useRef, useState } from 'react';
import { SAMPLE_GREETING, SAMPLE_HOOKS, SAMPLE_SHOTS, scriptToText } from '../sample.ts';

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
    <div role="status" className="fixed right-6 bottom-6 z-[60] flex items-center gap-2.5 rounded-2xl border border-line-strong bg-ink px-4 py-3 text-sm font-medium text-on-ink shadow-lg">
      <span className="h-2 w-2 rounded-full bg-brand" />
      <span>{toast}</span>
    </div>
  ) : null;
  return { copy, node };
}

// ---- Sample package ---------------------------------------------------------

export function SamplePackage({ appName }: { appName: string }) {
  const [tab, setTab] = useState<'hooks' | 'script' | 'tracking'>('hooks');
  const [lang, setLang] = useState<'all' | 'pidgin' | 'english'>('all');
  const { copy, node } = useToast();
  const hooks = SAMPLE_HOOKS.filter((h) => lang === 'all' || h.lang === lang);
  const small = 'rounded-[9px] bg-raised px-3 py-1.5 text-xs font-medium text-ink hover:bg-line-strong';
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 overflow-x-auto p-0.5">
          {([['hooks', 'Hooks'], ['script', 'Video script & shot list'], ['tracking', 'WhatsApp tracking']] as const).map(([k, label]) => (
            <button type="button" key={k} onClick={() => setTab(k)}
              className={`flex-none rounded-full border px-4 py-2 text-[13px] font-semibold whitespace-nowrap ${tab === k ? 'border-ink bg-ink text-on-ink' : 'border-line bg-card text-muted hover:text-ink'}`}>{label}</button>
          ))}
        </div>
        {tab === 'hooks' && (
          <div className="flex gap-0.5 rounded-full border border-line bg-card p-[3px]">
            {([['all', 'All'], ['pidgin', 'Pidgin'], ['english', 'English']] as const).map(([k, label]) => (
              <button type="button" key={k} onClick={() => setLang(k)} className={`rounded-full px-3 py-1.5 text-xs font-medium ${lang === k ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`}>{label}</button>
            ))}
          </div>
        )}
      </div>

      {tab === 'hooks' && (
        <div className="grid gap-4 sm:grid-cols-2">
          {hooks.map((h) => {
            return (
              <div key={h.text} className="flex flex-col justify-between gap-[18px] rounded-[20px] border border-line bg-card p-[22px] hover:border-line-strong">
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                    <span className="rounded-full border border-line bg-paper px-2.5 py-0.5 text-[11px] font-bold text-muted">{h.style}</span>
                    <span className="text-xs text-muted">{h.where}</span>
                  </div>
                  <p className="serif text-[20px] leading-snug text-pretty text-ink">“{h.text}”</p>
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
              <h3 className="text-[19px] font-bold text-ink">25-second vertical video</h3>
              <p className="mt-1 text-[13px] text-muted">Shoot it on your phone in 15 minutes, or hand it to a creator.</p>
            </div>
            <button type="button" onClick={() => copy(scriptToText(SAMPLE_SHOTS))} className="rounded-xl bg-raised px-4 py-2 text-[13px] font-semibold text-ink hover:bg-line-strong">Copy script</button>
          </div>
          <div className="mt-5 flex flex-col gap-3">
            {SAMPLE_SHOTS.map((r) => (
              <div key={r.time} className="flex flex-wrap gap-x-6 gap-y-3 rounded-2xl border border-line bg-paper p-[18px]">
                <div className="flex-[0_0_96px] text-xs font-bold text-muted tabular-nums">{r.time}</div>
                <div className="flex-[1_1_220px] text-[13px] leading-relaxed text-muted"><div className="mb-1 font-semibold text-body">{r.shot}</div>{r.direction}</div>
                <div className="flex-[1.4_1_260px] text-[15px] leading-normal text-ink">“{r.line}”</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'tracking' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-[22px] border border-good/30 bg-card p-[26px]">
            <div className="text-[11px] font-bold tracking-[0.08em] text-good">NO WEBSITE NEEDED</div>
            <h4 className="mt-2 text-[19px] font-bold text-ink">Click-to-WhatsApp setup</h4>
            <ol className="mt-[18px] flex flex-col gap-3 text-sm leading-relaxed text-body">
              <li className="flex gap-2.5"><span className="font-bold text-good">1.</span><span>Link your WhatsApp Business number to your Facebook Page.</span></li>
              <li className="flex gap-2.5"><span className="font-bold text-good">2.</span><span>Choose <strong className="text-ink">Engagement → Messaging apps</strong> when you create the ad.</span></li>
              <li className="flex gap-2.5"><span className="font-bold text-good">3.</span><span>Use a pre-filled greeting so you know which ad brought each buyer:</span></li>
            </ol>
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3.5 py-3">
              <code className="font-mono text-[13px] leading-snug text-accent">“{SAMPLE_GREETING}”</code>
              <button type="button" onClick={() => copy(SAMPLE_GREETING)} className={`flex-none ${small}`}>Copy</button>
            </div>
          </div>
          <div className="flex flex-col gap-[18px] rounded-[22px] border border-line bg-card p-[26px]">
            <div>
              <div className="text-[11px] font-bold tracking-[0.08em] text-accent">YOUR AD ACCOUNT</div>
              <h4 className="mt-2 text-[19px] font-bold text-ink">Guided account and billing setup</h4>
              <p className="mt-2.5 text-sm leading-relaxed text-pretty text-muted">Set up a Meta ad account in your own business name, with clear guidance on Naira vs dollar card billing. You pay Meta directly, with no middleman markup.</p>
            </div>
            <div className="mt-auto flex flex-col gap-2">
              <div className="flex justify-between rounded-xl border border-line bg-paper px-3.5 py-3 text-[13px]"><span className="text-muted">Account owner</span><span className="font-medium text-ink">You</span></div>
              <div className="flex justify-between rounded-xl border border-line bg-paper px-3.5 py-3 text-[13px]"><span className="text-muted">{appName}’s cut of ad spend</span><span className="font-medium text-good">₦0</span></div>
            </div>
          </div>
        </div>
      )}
      {node}
    </>
  );
}
