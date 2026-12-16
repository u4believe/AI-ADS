/**
 * The playbook, encoded. Every figure here is sourced in SOURCES below and
 * is December 2026 vintage. Review quarterly — CPMs and CTR benchmarks move.
 */

export const SOURCES: Record<string, string> = {
  googleAdsNg: "https://grey.co/blog/google-ads-cost-nigeria",
  metaNg: "https://grey.co/blog/facebook-ads-cost-nigeria",
  igNg: "https://sonibaze.ng/how-much-are-instagram-ads-nigeria/",
  programmatic: "https://owlclaw.com/benchmarks/programmatic-ads-benchmarks/",
  displayFormats: "https://owlclaw.com/benchmarks/display-ads-benchmarks/",
  ctrBenchmarks: "https://focus-digital.co/average-display-ad-ctr-benchmarks/",
  viewability: "https://www.webtonic.io/blog/banner-blindness-statistics-50fc9",
  ivt: "https://lead-spot.net/blog/b2b-display-advertising/",
  adstxtSpec: "https://support.google.com/displayvideo/answer/7509551",
  sellersJson: "https://kb.indexexchange.com/publishers/authorized_sellers/viewing_authorized_sellers.htm",
};

// ---------------------------------------------------------------------------
// Ad tech detection signatures
// ---------------------------------------------------------------------------

export type AdTechTier = "mainstream" | "header_bidding" | "native" | "managed" | "aggressive";

export type Signature = {
  id: string;
  label: string;
  tier: AdTechTier;
  /** Lowercase substrings searched in page HTML. Any match counts. */
  needles: string[];
  /** True when presence implies the site sells through open RTB. */
  impliesProgrammatic: boolean;
};

export const SIGNATURES: Signature[] = [
  {
    id: "gam",
    label: "Google Ad Manager (GPT)",
    tier: "mainstream",
    needles: ["securepubads.g.doubleclick.net", "googletag.", "gpt.js", "googletagservices"],
    impliesProgrammatic: true,
  },
  {
    id: "adsense",
    label: "Google AdSense",
    tier: "mainstream",
    needles: ["pagead2.googlesyndication.com", "adsbygoogle", "data-ad-client"],
    impliesProgrammatic: true,
  },
  {
    id: "prebid",
    label: "Prebid.js header bidding",
    tier: "header_bidding",
    needles: ["prebid.js", "pbjs.", "prebid-", "pbjs=window.pbjs"],
    impliesProgrammatic: true,
  },
  {
    id: "amazon_tam",
    label: "Amazon Publisher Services (TAM)",
    tier: "header_bidding",
    needles: ["apstag", "amazon-adsystem.com/aax2", "c.amazon-adsystem.com"],
    impliesProgrammatic: true,
  },
  {
    id: "pubmatic",
    label: "PubMatic",
    tier: "header_bidding",
    needles: ["pubmatic.com", "ads.pubmatic"],
    impliesProgrammatic: true,
  },
  {
    id: "magnite",
    label: "Magnite / Rubicon",
    tier: "header_bidding",
    needles: ["rubiconproject.com", "magnite.com"],
    impliesProgrammatic: true,
  },
  {
    id: "openx",
    label: "OpenX",
    tier: "header_bidding",
    needles: ["openx.net", "openx.com"],
    impliesProgrammatic: true,
  },
  {
    id: "indexexchange",
    label: "Index Exchange",
    tier: "header_bidding",
    needles: ["casalemedia.com", "indexww.com"],
    impliesProgrammatic: true,
  },
  {
    id: "xandr",
    label: "Xandr / AppNexus",
    tier: "header_bidding",
    needles: ["adnxs.com", "xandr.com"],
    impliesProgrammatic: true,
  },
  {
    id: "criteo",
    label: "Criteo",
    tier: "mainstream",
    needles: ["criteo.net", "criteo.com"],
    impliesProgrammatic: true,
  },
  {
    id: "medianet",
    label: "Media.net",
    tier: "mainstream",
    needles: ["media.net", "contextual.media.net"],
    impliesProgrammatic: true,
  },
  {
    id: "taboola",
    label: "Taboola",
    tier: "native",
    needles: ["taboola.com", "trc.taboola"],
    impliesProgrammatic: true,
  },
  {
    id: "outbrain",
    label: "Outbrain",
    tier: "native",
    needles: ["outbrain.com", "outbrainimg"],
    impliesProgrammatic: true,
  },
  {
    id: "ezoic",
    label: "Ezoic",
    tier: "managed",
    needles: ["ezoic.net", "ezojs.com", "ezoic.com"],
    impliesProgrammatic: true,
  },
  {
    id: "raptive",
    label: "Raptive / AdThrive",
    tier: "managed",
    needles: ["adthrive.com", "raptive.com"],
    impliesProgrammatic: true,
  },
  {
    id: "mediavine",
    label: "Mediavine",
    tier: "managed",
    needles: ["mediavine.com", "scripts.mediavine"],
    impliesProgrammatic: true,
  },
  // --- aggressive / low-tier: popunder, interstitial, push-notification ---
  {
    id: "adsterra",
    label: "Adsterra",
    tier: "aggressive",
    needles: ["adsterra.com", "highperformanceformat", "profitabledisplaynetwork"],
    impliesProgrammatic: false,
  },
  {
    id: "propeller",
    label: "PropellerAds / Monetag",
    tier: "aggressive",
    needles: ["propellerads.com", "monetag.com", "propu.net", "zoomzoomn.com"],
    impliesProgrammatic: false,
  },
  {
    id: "popads",
    label: "PopAds",
    tier: "aggressive",
    needles: ["popads.net", "popadscdn.net"],
    impliesProgrammatic: false,
  },
  {
    id: "exoclick",
    label: "ExoClick",
    tier: "aggressive",
    needles: ["exoclick.com", "exosrv.com", "exdynsrv.com"],
    impliesProgrammatic: false,
  },
  {
    id: "hilltopads",
    label: "HilltopAds",
    tier: "aggressive",
    needles: ["hilltopads.net", "hilltopads.com"],
    impliesProgrammatic: false,
  },
  {
    id: "adcash",
    label: "Adcash",
    tier: "aggressive",
    needles: ["adcash.com", "acscdn.com"],
    impliesProgrammatic: false,
  },
  {
    id: "clickadu",
    label: "Clickadu",
    tier: "aggressive",
    needles: ["clickadu.com", "mctrl.net"],
    impliesProgrammatic: false,
  },
  {
    id: "juicyads",
    label: "JuicyAds",
    tier: "aggressive",
    needles: ["juicyads.com", "juicyads.rocks"],
    impliesProgrammatic: false,
  },
];

/** Exchange domains worth recognising inside an ads.txt file. */
export const KNOWN_EXCHANGES = new Set([
  "google.com", "googletagservices.com", "doubleclick.net",
  "pubmatic.com", "rubiconproject.com", "magnite.com", "openx.com",
  "indexexchange.com", "appnexus.com", "xandr.com", "criteo.com",
  "smartadserver.com", "sovrn.com", "lijit.com", "media.net",
  "amazon-adsystem.com", "aps.amazon.com", "triplelift.com",
  "sharethrough.com", "33across.com", "yieldmo.com", "improvedigital.com",
  "adform.com", "smaato.com", "inmobi.com", "unity.com", "ironsrc.com",
  "taboola.com", "outbrain.com", "verizonmedia.com", "yahoo.com",
]);

/** ads.txt sellers whose presence signals aggressive/low-tier demand. */
export const AGGRESSIVE_SELLERS = new Set([
  "adsterra.com", "propellerads.com", "monetag.com", "popads.net",
  "exoclick.com", "hilltopads.net", "adcash.com", "clickadu.com",
  "juicyads.com", "trafficstars.com", "popcash.net", "adspyglass.com",
]);

// ---------------------------------------------------------------------------
// Buying routes
// ---------------------------------------------------------------------------

export type RouteId =
  | "google_ads_placement"
  | "google_ads_audience"
  | "dsp_open_exchange"
  | "pmp_deal"
  | "programmatic_guaranteed"
  | "direct_small"
  | "direct_established"
  | "sponsored_content"
  | "walled_garden";

export type Route = {
  id: RouteId;
  label: string;
  /** Lower is safer. 1 = no counterparty risk, 7 = assume total loss. */
  riskRank: number;
  pricing: string;
  minimum: string;
  timeToLive: string;
  fraudExposure: string;
  /** Payment flows to this party. */
  payee: "platform" | "publisher" | "dsp";
  notes: string;
};

export const ROUTES: Record<RouteId, Route> = {
  google_ads_placement: {
    id: "google_ads_placement",
    label: "Google Ads display, placement list",
    riskRank: 1,
    pricing: "₦70–₦280 per click",
    minimum: "None — can start at ₦5,000/day",
    timeToLive: "Same day",
    fraudExposure: "Near zero; you pay Google, filtering included",
    payee: "platform",
    notes: "Cheapest and safest way to buy a specific open-web site.",
  },
  google_ads_audience: {
    id: "google_ads_audience",
    label: "Google Ads display, audience targeting",
    riskRank: 1,
    pricing: "₦500–₦2,000 CPM",
    minimum: "None",
    timeToLive: "Same day",
    fraudExposure: "Near zero on payment; placement quality varies",
    payee: "platform",
    notes: "Use exclusion lists to keep off made-for-advertising inventory.",
  },
  dsp_open_exchange: {
    id: "dsp_open_exchange",
    label: "Open exchange via DSP",
    riskRank: 4,
    pricing: "$1–4 CPM",
    minimum: "$5,000–$25,000/month seat commitment",
    timeToLive: "1–3 weeks",
    fraudExposure: "No payment risk; 8–15% invalid traffic",
    payee: "dsp",
    notes: "Not accessible below the seat minimum.",
  },
  pmp_deal: {
    id: "pmp_deal",
    label: "Private marketplace deal",
    riskRank: 4,
    pricing: "$5–15 CPM",
    minimum: "DSP seat plus negotiated spend",
    timeToLive: "1–3 weeks",
    fraudExposure: "Low; 2–5% invalid traffic",
    payee: "dsp",
    notes: "Needs a deal ID from the publisher's SSP.",
  },
  programmatic_guaranteed: {
    id: "programmatic_guaranteed",
    label: "Programmatic guaranteed",
    riskRank: 3,
    pricing: "$10–30 CPM",
    minimum: "Negotiated",
    timeToLive: "2–4 weeks",
    fraudExposure: "Very low; under 1% invalid traffic",
    payee: "dsp",
    notes: "Fixed price, guaranteed volume, highest quality tier.",
  },
  direct_small: {
    id: "direct_small",
    label: "Direct booking, small publisher",
    riskRank: 5,
    pricing: "₦15,000–₦50,000 per week",
    minimum: "One booking",
    timeToLive: "24–72 hours",
    fraudExposure: "Highest — most losses occur here",
    payee: "publisher",
    notes: "Only after independent traffic verification and a short test.",
  },
  direct_established: {
    id: "direct_established",
    label: "Direct booking, established publisher",
    riskRank: 2,
    pricing: "₦200,000–₦450,000 per week",
    minimum: "One booking",
    timeToLive: "3–10 working days",
    fraudExposure: "Low — reputational constraint is real",
    payee: "publisher",
    notes: "Brand credibility; rarely efficient for direct response.",
  },
  sponsored_content: {
    id: "sponsored_content",
    label: "Sponsored article or press release",
    riskRank: 3,
    pricing: "₦15,000–₦25,000 small site; ₦220,000 established",
    minimum: "One post",
    timeToLive: "24–72 hours",
    fraudExposure: "Low — the artefact is permanent and inspectable",
    payee: "publisher",
    notes: "Best value in the direct market; carries lasting search value.",
  },
  walled_garden: {
    id: "walled_garden",
    label: "Meta / TikTok / YouTube self-serve",
    riskRank: 1,
    pricing: "₦450–₦2,000 CPM; ₦30–₦300 CPC",
    minimum: "None",
    timeToLive: "Same day",
    fraudExposure: "None on payment",
    payee: "platform",
    notes: "No third-party slot exists; buy inside their own system only.",
  },
};

// ---------------------------------------------------------------------------
// Performance benchmarks
// ---------------------------------------------------------------------------

export type FormatId =
  | "standard_banner_open_exchange"
  | "display_google_network"
  | "native"
  | "rich_media"
  | "retargeting";

export type Benchmark = {
  id: FormatId;
  label: string;
  ctrLow: number;
  ctrHigh: number;
  ctrGood: number;
  /** CTR above this is a fraud signal, not an achievement. */
  ctrSuspicious: number;
  source: string;
};

export const BENCHMARKS: Record<FormatId, Benchmark> = {
  standard_banner_open_exchange: {
    id: "standard_banner_open_exchange",
    label: "Standard banner, open exchange",
    ctrLow: 0.0007,
    ctrHigh: 0.0025,
    ctrGood: 0.0025,
    ctrSuspicious: 0.01,
    source: SOURCES.ctrBenchmarks!,
  },
  display_google_network: {
    id: "display_google_network",
    label: "Display, Google network (all formats)",
    ctrLow: 0.0040,
    ctrHigh: 0.0046,
    ctrGood: 0.007,
    ctrSuspicious: 0.02,
    source: SOURCES.ivt!,
  },
  native: {
    id: "native",
    label: "Native unit",
    ctrLow: 0.008,
    ctrHigh: 0.0116,
    ctrGood: 0.015,
    ctrSuspicious: 0.04,
    source: SOURCES.viewability!,
  },
  rich_media: {
    id: "rich_media",
    label: "Rich media",
    ctrLow: 0.012,
    ctrHigh: 0.0184,
    ctrGood: 0.02,
    ctrSuspicious: 0.05,
    source: SOURCES.viewability!,
  },
  retargeting: {
    id: "retargeting",
    label: "Retargeting display",
    ctrLow: 0.007,
    ctrHigh: 0.012,
    ctrGood: 0.012,
    ctrSuspicious: 0.03,
    source: SOURCES.displayFormats!,
  },
};

export const VIEWABILITY = {
  globalAverage: 0.65,
  desktopBanner: 0.64,
  native: 0.81,
  openExchange: 0.55,
  good: 0.70,
  alarmBelow: 0.50,
  /** MRC: 50% of pixels in view for 1 continuous second; 2s minimum adopting. */
  standard: "50% of pixels in view for 1 continuous second",
  source: SOURCES.viewability!,
};

export const IVT = {
  protected: 0.006,
  openExchangeLow: 0.08,
  openExchangeHigh: 0.15,
  unprotectedMultiplier: 14,
  alarmAbove: 0.10,
  source: SOURCES.ivt!,
};

export const CONVERSION = {
  displayRateLow: 0.006,
  displayRateHigh: 0.013,
  metaCplNgnLow: 500,
  metaCplNgnHigh: 5000,
  igCplNgnLow: 800,
  igCplNgnHigh: 2500,
  source: SOURCES.metaNg!,
};

/** Minimum volumes before a judgement means anything. */
export const SAMPLE_THRESHOLDS = {
  impressionsToJudgePlacement: 50_000,
  clicksToJudgePlacement: 1_000,
  conversionsToJudgeCreative: 100,
  minFlightDays: 7,
};

export const FREQUENCY = {
  minUseful: 3,
  recallLiftAt: 5,
  fatigueAbove: 7,
  recommendedDailyCap: 4,
  creativeRefreshWeeks: 3,
};

// ---------------------------------------------------------------------------
// Creative specs
// ---------------------------------------------------------------------------

export type SizeSpec = {
  size: string;
  name: string;
  where: string;
  priority: 1 | 2 | 3;
};

export const SIZES: SizeSpec[] = [
  { size: "300x250", name: "Medium rectangle", where: "More inventory than any other size", priority: 1 },
  { size: "320x50", name: "Mobile banner", where: "Dominant on Nigerian traffic", priority: 1 },
  { size: "320x100", name: "Large mobile banner", where: "Better CTR than 320x50", priority: 1 },
  { size: "728x90", name: "Leaderboard", where: "Desktop header and footer", priority: 2 },
  { size: "300x600", name: "Half page", where: "Highest viewability of the set", priority: 2 },
  { size: "160x600", name: "Wide skyscraper", where: "Desktop sidebar, declining inventory", priority: 3 },
  { size: "970x250", name: "Billboard", where: "Premium desktop, rate-card pricing", priority: 3 },
];

export const CREATIVE_RULES = {
  maxBytesGoogle: 150_000,
  targetBytesNigeria: 50_000,
  faceLiftLow: 0.25,
  faceLiftHigh: 0.40,
  verticalViewabilityLiftLow: 0.10,
  verticalViewabilityLiftHigh: 0.20,
  readingWindowSeconds: 2,
};
