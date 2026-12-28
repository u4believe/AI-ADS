'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** Tells Craft which page was opened (for usage measured per app). The first load also sends how long it took. */
export function UsageBeacon() {
  const path = usePathname();
  const first = useRef(true);
  useEffect(() => {
    let ms = 0;
    if (first.current) {
      first.current = false;
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      ms = nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd || nav.responseEnd) : 0;
    }
    const body = JSON.stringify({ screen: path, ms });
    try {
      if (!navigator.sendBeacon?.('/api/usage/beacon', new Blob([body], { type: 'application/json' }))) {
        void fetch('/api/usage/beacon', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
      }
    } catch { /* never in the owner's way */ }
  }, [path]);
  return null;
}
