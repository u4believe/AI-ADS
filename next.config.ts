import type { NextConfig } from 'next';

const config: NextConfig = {
  // Server-only packages loaded at runtime rather than bundled.
  serverExternalPackages: ['pg', '@anthropic-ai/sdk', 'ffmpeg-static'],
  poweredByHeader: false,
  // Files read while running, and the parts of the repository the website never uses (they would only add weight on Vercel).
  outputFileTracingIncludes: { '/**': ['./migrations/**/*', './content/**/*', './assets/fonts/**/*', './public/banner/**/*'] },
  outputFileTracingExcludes: { '/**': ['./android/**/*', './data/**/*', './docs/**/*', './test/**/*', './deploy/**/*', './scripts/**/*', './.env*', './node_modules/ffmpeg-static/**/*', './*.png', './*.html', './*.zip'] },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        // The service worker must never be cached, so a new version reaches phones at once.
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default config;
