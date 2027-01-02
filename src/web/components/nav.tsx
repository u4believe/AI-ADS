'use client';
/** Getting around: the sidebar on wide screens, five tabs on phones, and the light/dark switch. */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LinkWait } from './button.tsx';
import { GROUPS, Icon } from './nav-items.tsx';

/** Which menu item a page belongs to: the margin check is part of campaigns, the plan part of settings. */
function activeHref(path: string) {
  if (path.startsWith('/margin')) return '/campaigns';
  if (path.startsWith('/plan')) return '/settings';
  const all = [...GROUPS.flatMap((g) => g.items.map(([href]) => href as string)), '/admin', '/more'];
  return all.find((h) => path === h.split('?')[0] || path.startsWith(`${h.split('?')[0]}/`)) ?? '';
}

export function SideNav({ admin }: { admin: boolean }) {
  const active = activeHref(usePathname());
  const link = (href: string, label: string, icon: string) => (
    <Link key={href} href={href} aria-current={active === href ? 'page' : undefined}
      className={`flex items-center gap-2.5 rounded-[10px] px-2.5 py-[9px] text-[13.5px] ${active === href ? 'bg-card font-bold text-ink ring-1 ring-line' : 'font-medium text-muted hover:bg-raised hover:text-ink'}`}><Icon name={icon} size={16} />{label}<LinkWait /></Link>
  );
  return (
    <nav aria-label="Main" className="flex flex-col gap-5">
      {GROUPS.map((g) => (
        <div key={g.label}>
          <div className="px-2.5 pb-1.5 text-[10.5px] font-bold tracking-[0.08em] text-muted uppercase">{g.label}</div>
          {g.items.map(([href, label, icon]) => link(href, label, icon))}
          {g.label === 'Account' && admin && link('/admin', 'Back office', 'office')}
        </div>
      ))}
    </nav>
  );
}

export function BottomNav({ waiting }: { waiting: boolean }) {
  const active = activeHref(usePathname());
  const tabs = [...GROUPS[0].items, ['/more', 'More', 'more']] as [string, string, string][];
  const current = tabs.some(([h]) => h === active) ? active : '/more';
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
      {tabs.map(([href, label, icon]) => {
        const on = href === current;
        return (
          <Link key={href} href={href} aria-current={on ? 'page' : undefined} className={`relative flex h-16 min-w-0 flex-col items-center justify-center gap-[3px] text-[11px] ${on ? 'font-bold text-ink' : 'font-medium text-muted'}`}>
            {on && <span className="absolute top-0 h-[2.5px] w-7 rounded-b bg-brand" />}
            <span className="relative"><Icon name={icon} size={21} />{href === '/campaigns' && waiting && <span className="absolute -top-px -right-1 h-2 w-2 rounded-full border-[1.5px] border-paper bg-brand" />}</span>
            <span className="max-w-full truncate">{label}{href === '/campaigns' && waiting && <span className="sr-only">, waiting for you</span>}</span>
            <span className="absolute top-1 right-2"><LinkWait className="h-3 w-3" /></span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Light or dark, remembered on this device. The page's first script (app/layout.tsx) applies it before anything is drawn. */
export function ThemeButton({ className = '' }: { className?: string }) {
  const toggle = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('craft-theme', next); } catch { /* private window: lasts until the page closes */ }
  };
  return (
    <button type="button" onClick={toggle} aria-label="Switch between light and dark" className={`flex h-9 w-9 items-center justify-center rounded-full border border-line bg-card text-ink hover:border-ink ${className}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>
    </button>
  );
}
