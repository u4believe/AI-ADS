import Link from 'next/link';
import { logoutAction } from '../../web/actions.ts';
import { Logo } from '../../web/components/ui.tsx';
import { requireOwner } from '../../web/server.ts';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/interview?review=1', label: 'Your business' },
  { href: '/ad-account', label: 'Ad account' },
  { href: '/websites', label: 'Websites' },
  { href: '/publish-guide', label: 'Publish guide' },
  { href: '/settings', label: 'Settings' },
];

export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const session = await requireOwner();
  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_50%_-10%,rgba(236,72,153,0.08),transparent_55%)]">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-paper/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-8 gap-y-2 px-4 py-3.5">
          <Logo href="/dashboard" />
          <nav className="flex flex-1 flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="hover:text-white">{n.label}</Link>)}
            {session.isAdmin && <Link href="/admin" className="font-medium text-brand-light hover:text-white">Back office</Link>}
          </nav>
          <form action={logoutAction}>
            <button className="rounded-full border border-white/10 bg-white/[0.08] px-4 py-1.5 text-[13px] font-medium text-zinc-200 hover:bg-white/[0.14]">Log out</button>
          </form>
        </div>
      </header>
      {children}
    </div>
  );
}
