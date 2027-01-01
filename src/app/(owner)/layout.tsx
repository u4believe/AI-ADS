import { logoutAction } from '../../web/actions.ts';
import { BottomNav, SideNav, ThemeButton } from '../../web/components/nav.tsx';
import { Logo } from '../../web/components/ui.tsx';
import { campaignsOf, requireOwner } from '../../web/server.ts';

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const session = await requireOwner();
  const waiting = (await campaignsOf(session)).some((c) => c.needsOwner);
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-5 overflow-y-auto border-r border-line bg-paper px-3.5 py-5 lg:flex">
        <div className="px-1.5"><Logo href="/dashboard" /></div>
        <div className="w-fit max-w-full truncate rounded-full border border-line bg-card px-2.5 py-0.5 text-xs font-bold text-muted">{session.businessName}</div>
        <SideNav admin={session.isAdmin} />
        <div className="mt-auto flex items-center justify-between border-t border-line pt-3">
          <form action={logoutAction}><button className="px-2 py-1.5 text-[13px] font-semibold text-muted hover:text-ink">Sign out</button></form>
          <ThemeButton />
        </div>
      </aside>
      <div className="min-w-0 pb-20 lg:pb-0">
        <header className="flex items-center justify-between px-4 pt-4 lg:hidden"><Logo href="/dashboard" /><ThemeButton /></header>
        {children}
      </div>
      <BottomNav waiting={waiting} />
    </div>
  );
}
