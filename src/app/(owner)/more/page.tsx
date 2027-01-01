import Link from 'next/link';
import { usageFor } from '../../../core/usage.ts';
import { logoutAction } from '../../../web/actions.ts';
import { GROUPS, Icon } from '../../../web/components/nav-items.tsx';
import { Button, Card, Page, Pill } from '../../../web/components/ui.tsx';
import { db, requireOwner } from '../../../web/server.ts';

/** The fifth tab on phones: everything that is not one of the other four. */
export default async function More() {
  const s = await requireOwner();
  const u = await usageFor(await db(), s.clientId);
  const left = u.plan ? Math.max(0, Math.min(100, Math.round((u.ai_left_usd_micro / Math.max(1, u.ai_cap_usd_micro)) * 100))) : null;
  const items = [...GROUPS.slice(1).flatMap((g) => g.items.map((i) => [...i] as [string, string, string])), ...(s.isAdmin ? [['/admin', 'Back office', 'office'] as [string, string, string]] : [])];
  return (
    <Page title="Account and tools">
      <Card>
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="truncate font-bold">{s.businessName}</div><div className="truncate text-[13px] text-muted">{s.email}</div></div>{u.plan && <Pill tone="warn">{u.plan === 'testing' ? 'Free while testing' : u.plan}</Pill>}</div>
        {left !== null && <div className="mt-4"><div className="mb-1.5 flex justify-between text-xs text-muted"><span>AI allowance left this month</span><span className="tabular-nums">{left}%</span></div><div className="h-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-ink" style={{ width: `${left}%` }} /></div></div>}
      </Card>
      <ul className="border-t border-line">
        {items.map(([href, label, icon]) => <li key={href} className="border-b border-line"><Link href={href} className="flex items-center gap-3 py-4 font-semibold"><Icon name={icon} /><span className="flex-1">{label}</span><span aria-hidden className="text-muted">›</span></Link></li>)}
      </ul>
      <form action={logoutAction}><Button type="submit" variant="secondary" className="w-full">Sign out</Button></form>
    </Page>
  );
}
