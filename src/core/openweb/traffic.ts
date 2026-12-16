import { config } from "./config.ts";
import { TtlCache } from "./net.ts";
import { fetchText } from "./net.ts";

export type TrafficEstimate = {
  available: boolean;
  provider: "similarweb" | "semrush" | null;
  domain: string;
  monthlyVisits: number | null;
  topCountries: Array<{ country: string; share: number }> | null;
  /** Fraction of sessions arriving with no referrer. >0.40 is a bot signal. */
  directShare: number | null;
  bounceRate: number | null;
  avgVisitDurationSeconds: number | null;
  notes: string[];
  manualInstruction?: string;
};

export type ClaimCheck = {
  claimed: number;
  estimated: number | null;
  ratio: number | null;
  verdict: "within_tolerance" | "overstated" | "cannot_verify";
  toleranceRatio: number;
  note: string;
};

const cache = new TtlCache<TrafficEstimate>(6 * 60 * 60 * 1000);

const MANUAL = [
  "No traffic API is configured, so this check is manual and must be completed before any direct booking.",
  "1. Look the domain up in SimilarWeb or Semrush and record the monthly visits estimate.",
  "2. Compare it against the publisher's claim. A ratio above 3x is an automatic fail.",
  "3. Ask for read-only GA4 access or a live screen-share. Never accept a screenshot.",
  "Then call site_record_manual_checks with what you found so the report and the payment guardrails can use it.",
].join(" ");

export async function trafficEstimate(domain: string): Promise<TrafficEstimate> {
  return cache.wrap(domain, async () => {
    if (config.providers.similarweb) {
      return similarweb(domain);
    }
    if (config.providers.semrush) {
      return semrush(domain);
    }
    return {
      available: false,
      provider: null,
      domain,
      monthlyVisits: null,
      topCountries: null,
      directShare: null,
      bounceRate: null,
      avgVisitDurationSeconds: null,
      notes: ["Traffic estimation is unconfigured. No figure is guessed."],
      manualInstruction: MANUAL,
    };
  });
}

async function similarweb(domain: string): Promise<TrafficEstimate> {
  const base = "https://api.similarweb.com/v1/website";
  const key = config.providers.similarweb;
  const url = `${base}/${encodeURIComponent(domain)}/total-traffic-and-engagement/visits?api_key=${encodeURIComponent(key)}&granularity=monthly&main_domain_only=true`;
  const res = await fetchText(url, { maxBytes: 2_000_000, accept: "application/json" });

  const fail = (msg: string): TrafficEstimate => ({
    available: false, provider: "similarweb", domain, monthlyVisits: null,
    topCountries: null, directShare: null, bounceRate: null,
    avgVisitDurationSeconds: null, notes: [msg], manualInstruction: MANUAL,
  });

  if (!res.ok) return fail(`SimilarWeb request failed (status ${res.status}).`);

  try {
    const body = JSON.parse(res.text) as { visits?: Array<{ visits?: number }> };
    const series = body.visits ?? [];
    const latest = series.length ? series[series.length - 1]?.visits ?? null : null;
    return {
      available: latest !== null,
      provider: "similarweb",
      domain,
      monthlyVisits: latest,
      topCountries: null,
      directShare: null,
      bounceRate: null,
      avgVisitDurationSeconds: null,
      notes: latest === null
        ? ["SimilarWeb returned no visits series for this domain."]
        : ["Engagement fields need additional SimilarWeb endpoints; visits only here."],
    };
  } catch {
    return fail("SimilarWeb response did not parse.");
  }
}

async function semrush(domain: string): Promise<TrafficEstimate> {
  const key = config.providers.semrush;
  const url = `https://api.semrush.com/analytics/ta/v3/summary?key=${encodeURIComponent(key)}&targets=${encodeURIComponent(domain)}&export_columns=target,visits,bounce_rate,time_on_site`;
  const res = await fetchText(url, { maxBytes: 1_000_000, accept: "text/plain" });

  if (!res.ok) {
    return {
      available: false, provider: "semrush", domain, monthlyVisits: null,
      topCountries: null, directShare: null, bounceRate: null,
      avgVisitDurationSeconds: null,
      notes: [`Semrush request failed (status ${res.status}).`], manualInstruction: MANUAL,
    };
  }

  // Semrush returns semicolon-delimited rows with a header line.
  const lines = res.text.trim().split(/\r?\n/);
  const row = lines[1]?.split(";") ?? [];
  const visits = Number(row[1]);
  const bounce = Number(row[2]);
  const time = Number(row[3]);

  return {
    available: Number.isFinite(visits),
    provider: "semrush",
    domain,
    monthlyVisits: Number.isFinite(visits) ? visits : null,
    topCountries: null,
    directShare: null,
    bounceRate: Number.isFinite(bounce) ? bounce : null,
    avgVisitDurationSeconds: Number.isFinite(time) ? time : null,
    notes: Number.isFinite(visits) ? [] : ["Semrush returned no usable row for this domain."],
  };
}

export function checkClaim(claimedMonthlyVisits: number, estimate: TrafficEstimate): ClaimCheck {
  const tolerance = config.maxTrafficClaimRatio;
  if (!estimate.available || estimate.monthlyVisits === null || estimate.monthlyVisits <= 0) {
    return {
      claimed: claimedMonthlyVisits,
      estimated: null,
      ratio: null,
      verdict: "cannot_verify",
      toleranceRatio: tolerance,
      note: "No independent estimate available. Verify manually before paying; do not treat this as a pass.",
    };
  }
  const ratio = claimedMonthlyVisits / estimate.monthlyVisits;
  return {
    claimed: claimedMonthlyVisits,
    estimated: estimate.monthlyVisits,
    ratio: Number(ratio.toFixed(2)),
    verdict: ratio > tolerance ? "overstated" : "within_tolerance",
    toleranceRatio: tolerance,
    note: ratio > tolerance
      ? `Claim is ${ratio.toFixed(1)}x the independent estimate, above the ${tolerance}x tolerance. Treat the claim as fabricated and walk away.`
      : `Claim is ${ratio.toFixed(1)}x the independent estimate, within the ${tolerance}x tolerance.`,
  };
}
