/**
 * Settings for buying on open websites. Every key is optional: a check with no provider configured says so and
 * gives the manual step instead of guessing a number.
 */
const str = (name: string, fallback: string) => (process.env[name] ? String(process.env[name]) : fallback);
const num = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isFinite(n) ? n : fallback;
};
const bool = (name: string, fallback: boolean) => (process.env[name] ? /^(1|true|yes|on)$/i.test(String(process.env[name])) : fallback);

export const config = {
  get userAgent() { return str('CRAFT_USER_AGENT', 'CraftAdsBot/1.0 (+https://craft.ng/bot)'); },
  get fetchTimeoutMs() { return num('CRAFT_FETCH_TIMEOUT_MS', 8000); },
  get maxHtmlBytes() { return num('CRAFT_MAX_HTML_BYTES', 1_500_000); },
  get respectRobots() { return bool('CRAFT_RESPECT_ROBOTS', true); },
  get rdapBase() { return str('CRAFT_RDAP_BASE', 'https://rdap.org/domain'); },
  get currency() { return 'NGN'; },
  /** Last-resort rate only: the live rate (src/core/fx.ts) is used whenever it can be fetched. */
  get usdNgnRate() { return num('CRAFT_USD_NGN_RATE', 1530); },
  get firstBookingMaxNgn() { return num('CRAFT_FIRST_BOOKING_MAX_NGN', 50_000); },
  get firstBookingMaxDays() { return num('CRAFT_FIRST_BOOKING_MAX_DAYS', 7); },
  get minDirectQualityScore() { return num('CRAFT_MIN_DIRECT_QUALITY_SCORE', 45); },
  get maxTrafficClaimRatio() { return num('CRAFT_MAX_TRAFFIC_CLAIM_RATIO', 3); },
  /** Holding money for publishers is a regulated activity in Nigeria: off until the licensing position is settled. */
  get escrowEnabled() { return bool('AIADS_ESCROW_ENABLED', false); },
  providers: {
    get similarweb() { return str('SIMILARWEB_API_KEY', ''); },
    get semrush() { return str('SEMRUSH_API_KEY', ''); },
  },
};

/** What this deployment can do, so screens and agents can tell a missing provider from a missing result. */
export function capabilities() {
  return {
    adstxt: true,
    sellersJson: true,
    pageInspection: true,
    domainAge: true,
    trafficEstimate: Boolean(config.providers.similarweb || config.providers.semrush),
    trafficProvider: config.providers.similarweb ? 'similarweb' : config.providers.semrush ? 'semrush' : null,
    escrow: config.escrowEnabled,
    neverAutomatable: [
      'Live GA4 access: only the publisher can grant it',
      'Installing the ad tag: happens on the publisher’s site',
      'Signing an insertion order',
      'Sighting the live placement from an unfamiliar device and network',
      'Publisher-side viewability on a direct booking',
    ],
  };
}
