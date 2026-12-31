import Link from 'next/link';
import { MIN_ADS, MIN_EACH, MIN_TO_TRUST, type Score } from '../../../../core/craftai/judge.ts';
import { craftAiStatus } from '../../../../core/craftai/status.ts';
import { uncheckedWordings } from '../../../../core/library/client-details.ts';
import { adminClientDetailsAction } from '../../../../web/actions.ts';
import { Button, Card, Page, Pill } from '../../../../web/components/ui.tsx';
import { db, learningDb, requireAdmin } from '../../../../web/server.ts';

const STEP: Record<string, string> = { offer: 'offers', angle: 'angles', hook: 'hooks', copy: 'ads', tracking: 'tracking plan' };

function Row({ name, s }: { name: string; s: Score }) {
  return (
    <tr className="border-t border-line">
      <td className="py-2 pr-3">{name}</td><td className="py-2 tabular-nums">{s.ads}</td>
      <td className="py-2 tabular-nums">{s.ads ? `${s.right} (${Math.round((s.right / s.ads) * 100)}%)` : '—'}</td>
      <td className="py-2 tabular-nums">{s.ads ? `${s.plainRight} (${Math.round((s.plainRight / s.ads) * 100)}%)` : '—'}</td>
    </tr>
  );
}

/** Craft's own AI: what it has been taught, what it may learn from, and how its silent judge is doing. For admins only. */
export default async function CraftAiPage() {
  await requireAdmin();
  const learning = await learningDb();
  const [s, answers, names, unchecked] = await Promise.all([
    craftAiStatus(await db(), learning),
    learning.all<{ id: string; topic: string | null; question: string; answer: string; used_for: string[]; audience: string }>('SELECT id, topic, question, answer, used_for, audience FROM expert_answers ORDER BY audience, topic, id'),
    learning.all<{ name: string }>('SELECT name FROM client_details ORDER BY name'),
    uncheckedWordings(learning),
  ]);
  const j = s.judge;
  return (
    <Page title="Craft AI" width="max-w-6xl" lead="Craft’s own AI, learning beside the models that do the work today. Nothing here changes what owners see, except the ads creator’s advice, which the writers use.">
      <p className="text-sm"><Link className="underline" href="/admin">← Back office</Link></p>

      <Card>
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">The judge</h2><Pill>silent mode</Pill></div>
        <p className="mt-1 text-sm text-muted">It guesses which ads will win before the result is known. {j.verdict}</p>
        {j.version ? (
          <>
            <table className="mt-4 w-full text-sm">
              <thead><tr className="text-left text-muted"><th className="py-1">Ads it never learned from</th><th>Ads</th><th>Judge right</th><th>Plain guess right</th></tr></thead>
              <tbody><Row name="Test ads, set aside for good" s={j.test!} /><Row name="New ads, guessed before the result" s={j.live} /></tbody>
            </table>
            <p className="mt-3 text-xs text-muted">Version {j.version}, {j.madeAt}, learned from {j.trainedOn} ads. {j.live.waiting} guesses are waiting for a result. The plain guess always picks the commoner result; under {MIN_TO_TRUST} ads, a difference can be luck. It has also noted its opinion on {j.onCampaigns} ads in owners’ campaigns.</p>
          </>
        ) : <p className="mt-3 text-sm">It starts by itself once {MIN_ADS} ads have a clear result and permission for training, with at least {MIN_EACH} winners and {MIN_EACH} losers. Record the permission in <Link className="underline" href="/admin/ad-results">Ad results</Link>.</p>}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">The training record</h2>
        <ul className="mt-2 space-y-1 text-sm">
          <li><span className="tabular-nums">{s.record.ads}</span> ads with real results, <span className="tabular-nums">{s.record.cleared}</span> cleared for training, <span className="tabular-nums">{s.record.writer}</span> of them known to be written by a person.</li>
          <li><span className="tabular-nums">{s.record.campaigns}</span> owner campaigns recorded: what was offered, what they chose, and <span className="tabular-nums">{s.record.edits}</span> with their own edits. None is used for training until owners can agree to it.</li>
        </ul>
      </Card>

      <Card>
        <div id="client-details" className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">Client details</h2>{unchecked.length > 0 && <Pill tone="warn">{unchecked.length} to check</Pill>}</div>
        <p className="mt-1 text-sm text-muted">Phone numbers, links, emails and handles are removed from connected ads by themselves. Names need you: add any business, brand or person here and it is removed everywhere. An ad is not learned from until its words are checked.</p>
        <form action={adminClientDetailsAction} className="mt-3 flex flex-wrap gap-2">
          <input name="names" aria-label="Names to remove" placeholder="Names to remove, separated by commas" className="min-w-64 flex-1 rounded-lg border border-line bg-transparent px-3 py-2 text-sm" />
          <Button type="submit" variant="secondary">Remove from all ads</Button>
        </form>
        {names.length > 0 && (
          <details className="mt-3 text-sm"><summary className="cursor-pointer">{names.length} names removed</summary>
            <ul className="mt-2 flex flex-wrap gap-2">{names.map((n) => (
              <li key={n.name}><form action={adminClientDetailsAction} className="flex items-center gap-1 rounded-full border border-line px-3 py-1">
                <input type="hidden" name="remove" value={n.name} />{n.name}<button type="submit" className="text-muted hover:text-white" aria-label={`Stop removing ${n.name}`}>×</button>
              </form></li>
            ))}</ul>
          </details>
        )}
        {unchecked.slice(0, 20).map((w) => (
          <form key={w.key} action={adminClientDetailsAction} className="mt-4 border-t border-line pt-3 text-sm">
            <p className="text-xs text-muted">{w.campaign ?? 'Unknown campaign'} · {w.ads} {w.ads === 1 ? 'ad' : 'ads'}</p>
            <p className="mt-1 whitespace-pre-wrap">{[w.headline, w.text].filter(Boolean).join('\n')}</p>
            <input type="hidden" name="checked" value={w.key} />
            <div className="mt-2 flex flex-wrap gap-2">
              <input name="names" aria-label="Names still in these words" placeholder="Any names still in it?" className="min-w-52 flex-1 rounded-lg border border-line bg-transparent px-3 py-2 text-sm" />
              <Button type="submit" variant="secondary">Checked</Button>
            </div>
          </form>
        ))}
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">What the ads creator taught us</h2>
        <p className="mt-1 text-sm text-muted">{s.expert.forAi} answers the writers use, {s.expert.forTeam} kept for the team only (clients, fees and his own campaigns).</p>
        {answers.length === 0 && <p className="mt-3 text-sm">No answers brought in yet.</p>}
        <dl className="mt-3 space-y-4 text-sm">
          {answers.map((a) => (
            <div key={a.id} className="border-t border-line pt-3">
              <dt className="font-medium">{a.question} {a.audience === 'team' ? <Pill tone="warn">team only</Pill> : <Pill>{a.used_for.map((u) => STEP[u] ?? u).join(', ')}</Pill>}</dt>
              <dd className="mt-1 whitespace-pre-wrap text-muted">{a.answer}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </Page>
  );
}
