/** The list of an owner's campaigns, used on Home and on the Campaigns page. */
import Link from 'next/link';
import type { CampaignRow } from '../server.ts';
import { Pill } from './ui.tsx';

export const STAGE_LABEL: Record<string, string> = {
  offers: 'Writing offers', offer_approval: 'Choose an offer', angles: 'Writing angles', angle_approval: 'Keep three angles',
  hooks: 'Writing hooks', critic: 'Scoring hooks', selection: 'Star your hooks', copy_and_briefs: 'Writing ads', tracking_plan: 'Writing tracking plan', complete: 'Package ready',
};
/** What the owner has to do when it is their turn. */
export const TURN: Record<string, string> = { offer_approval: 'Pick one of three offers', angle_approval: 'Keep three of five angles', selection: 'Star the hooks you like' };

export function CampaignList({ rows }: { rows: CampaignRow[] }) {
  return (
    <ul className="border-t border-line">
      {rows.map((c) => (
        <li key={c.id} className="border-b border-line">
          <Link href={c.href} className="flex items-center justify-between gap-3 py-3.5 hover:bg-paper">
            <div className="min-w-0">
              <div className="truncate font-semibold">{c.goal || 'Campaign'}</div>
              <div className="text-xs text-muted">Started {new Date(c.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' })}</div>
            </div>
            <span className="shrink-0">{c.failed ? <Pill tone="bad">Needs attention</Pill> : <Pill tone={c.stage === 'complete' ? 'good' : c.needsOwner ? 'warn' : 'neutral'}>{STAGE_LABEL[c.stage] ?? c.stage}</Pill>}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
