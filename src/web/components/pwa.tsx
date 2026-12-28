'use client';
import { useEffect } from 'react';

/** Registers the service worker (public/sw.js) so the web app can be installed and shows a page when offline. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    // Not during development: a cached worker would get in the way of hot reloading.
    if (process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => { /* the site works without it */ });
  }, []);
  return null;
}
