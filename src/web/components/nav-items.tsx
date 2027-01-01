/** The menu: its items and icons, used by the sidebar, the phone tabs and the More page. */
const ICONS: Record<string, string> = {
  home: 'm3 9.5 9-7 9 7V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  campaigns: 'm3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6',
  interview: 'M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4h6v3H9zM9 12h6M9 16h4',
  results: 'M3 3v18h18M8 18v-6M13 18V8M18 18V5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  card: 'M3 6h18v12H3zM3 10h18',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.6 9h16.8M3.6 15h16.8M12 3a14.5 14.5 0 0 0 0 18M12 3a14.5 14.5 0 0 1 0 18',
  guide: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19a2 2 0 0 1 2-2h13',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6',
  office: 'M4 21V5l8-3 8 3v16M9 9h.01M15 9h.01M9 13h.01M15 13h.01M10 21v-4h4v4',
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d={ICONS[name]} /></svg>;
}

export const GROUPS = [
  { label: 'Core', items: [['/dashboard', 'Home', 'home'], ['/campaigns', 'Campaigns', 'campaigns'], ['/interview?review=1', 'Interview', 'interview'], ['/results', 'Results', 'results']] },
  { label: 'Advertise', items: [['/connections', 'Connected accounts', 'link'], ['/ad-account', 'Set up Meta ads', 'card'], ['/websites', 'Website ads', 'globe'], ['/publish-guide', 'Publish guide', 'guide']] },
  { label: 'Account', items: [['/settings', 'Settings and plan', 'settings']] },
] as const;
