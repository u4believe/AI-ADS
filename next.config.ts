import type { NextConfig } from 'next';

const config: NextConfig = {
  // Server-only packages loaded at runtime rather than bundled.
  serverExternalPackages: ['pg', '@anthropic-ai/sdk'],
  poweredByHeader: false,
};

export default config;
