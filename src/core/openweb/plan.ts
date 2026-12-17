import { config } from "./config.ts";
import {
  BENCHMARKS, CONVERSION, FREQUENCY, ROUTES, SAMPLE_THRESHOLDS, SOURCES,
  type FormatId, type RouteId,
} from "./data.ts";

export type Objective = "awareness" | "traffic" | "leads" | "sales";

export type PlanInput = {
  budgetNgn: number;
  objective: Objective;
  durationDays: number;
  /** Sites already assessed and cleared, if the plan is site-specific. */
  sites?: Array<{ domain: string; routeId: RouteId; qualityScore?: number }>;
  /** Override the default split; must sum to ~1. */
  allocationOverride?: Partial<Record<RouteId, number>>;
};

/** What Craft's own imported results say a lead or order costs for this business's type, when reliable. */
export type ComparisonBenchmark = { per: string; lowNgn: number; highNgn: number; typicalNgn: number; campaigns: number; label: string };

export type Allocation = {
  routeId: RouteId;
  label: string;
  share: number;
  budgetNgn: number;
  rationale: string;
};

export type Forecast = {
  basis: FormatId;
  basisLabel: string;
  assumedCpmNgn: { low: number; high: number };
  impressions: { low: number; high: number };
  clicks: { low: number; high: number };
  conversions: { low: number; high: number };
  costPerClickNgn: { low: number; high: number };
  costPerConversionNgn: { low: number; high: number };
  reachAtFrequency: { frequency: number; uniquePeople: { low: number; high: number } };
  source: string;
};

export type MediaPlan = {
  input: PlanInput;
  currency: string;
  dailyBudgetNgn: number;
  allocations: Allocation[];
  forecast: Forecast;
  benchmarkComparison: {
    metaCplNgn: { low: number; high: number };
    /** What the comparison used: Craft's own results for this type of business, or the general Meta range. */
    basis: string;
    verdict: string;
  };
  sampleSizeCheck: {
    willReachImpressionThreshold: boolean;
    willReachClickThreshold: boolean;
    thresholds: typeof SAMPLE_THRESHOLDS;
    note: string;
  };
  frequencyGuidance: typeof FREQUENCY & { note: string };
  warnings: string[];
  /** The dollar–naira rate used for dollar-priced routes, and where it came from. */
  fx: PlanFx;
  whatCraftDoes: string[];
  whatNeedsAHuman: string[];
};

/** Default route split by objective. Walled gardens dominate for response
 *  objectives because that is what the Nigerian benchmark data supports. */
const DEFAULT_SPLIT: Record<Objective, Partial<Record<RouteId, number>>> = {
  awareness: { walled_garden: 0.45, google_ads_audience: 0.25, direct_established: 0.20, sponsored_content: 0.10 },
  traffic: { walled_garden: 0.50, google_ads_placement: 0.30, google_ads_audience: 0.20 },
  leads: { walled_garden: 0.65, google_ads_placement: 0.25, sponsored_content: 0.10 },
  sales: { walled_garden: 0.70, google_ads_placement: 0.30 },
};

const OBJECTIVE_BASIS: Record<Objective, FormatId> = {
  awareness: "standard_banner_open_exchange",
  traffic: "display_google_network",
  leads: "display_google_network",
  sales: "retargeting",
};

function round(n: number): number {
  return Math.round(n);
}

/** The dollar–naira rate a plan converts dollar prices with (live rate plus a safety margin, from src/core/fx.ts). */
export interface PlanFx { rate: number; market: number; marginPct: number; source: string; asOf: string | null; note: string }

export function buildMediaPlan(input: PlanInput, compare?: ComparisonBenchmark | null, fx?: PlanFx): MediaPlan {
  const usdNgn = fx?.rate ?? config.usdNgnRate;
  const warnings: string[] = [];

  if (input.budgetNgn <= 0) throw new Error("budgetNgn must be positive.");
  if (input.durationDays <= 0) throw new Error("durationDays must be positive.");

  if (input.durationDays < SAMPLE_THRESHOLDS.minFlightDays) {
    warnings.push(
      `Flight is ${input.durationDays} days, under the ${SAMPLE_THRESHOLDS.minFlightDays}-day minimum. Weekday and weekend behaviour will not both be represented.`,
    );
  }

  const split = input.allocationOverride ?? DEFAULT_SPLIT[input.objective];
  const entries = Object.entries(split).filter(([, v]) => (v ?? 0) > 0) as Array<[RouteId, number]>;
  const totalShare = entries.reduce((s, [, v]) => s + v, 0);
  if (Math.abs(totalShare - 1) > 0.02) {
    warnings.push(`Allocation shares sum to ${totalShare.toFixed(2)}; normalising to 1.`);
  }

  const allocations: Allocation[] = entries.map(([routeId, share]) => {
    const normalised = share / totalShare;
    const route = ROUTES[routeId];
    return {
      routeId,
      label: route.label,
      share: Number(normalised.toFixed(3)),
      budgetNgn: round(input.budgetNgn * normalised),
      rationale: route.notes,
    };
  });

  // --- forecast ----------------------------------------------------------
  // Blended CPM from the Nigerian figures: walled gardens ₦450–₦2,000,
  // Google display ₦500–₦2,000, open exchange $1–4 converted at the
  // live rate plus the safety margin. Direct bookings are fixed-fee and modelled separately.
  const cpmByRoute: Partial<Record<RouteId, { low: number; high: number }>> = {
    walled_garden: { low: 450, high: 2000 },
    google_ads_audience: { low: 500, high: 2000 },
    google_ads_placement: { low: 600, high: 2400 },
    dsp_open_exchange: { low: 1 * usdNgn, high: 4 * usdNgn },
    pmp_deal: { low: 5 * usdNgn, high: 15 * usdNgn },
    programmatic_guaranteed: { low: 10 * usdNgn, high: 30 * usdNgn },
    direct_small: { low: 800, high: 6000 },
    direct_established: { low: 1500, high: 12000 },
    sponsored_content: { low: 1000, high: 8000 },
  };

  let weightedLow = 0;
  let weightedHigh = 0;
  for (const a of allocations) {
    const cpm = cpmByRoute[a.routeId] ?? { low: 1000, high: 4000 };
    weightedLow += cpm.low * a.share;
    weightedHigh += cpm.high * a.share;
  }

  const basis = OBJECTIVE_BASIS[input.objective];
  const bench = BENCHMARKS[basis];

  // Low CPM pairs with high impressions, so cross the bounds.
  const impressionsHigh = (input.budgetNgn / weightedLow) * 1000;
  const impressionsLow = (input.budgetNgn / weightedHigh) * 1000;

  const clicksLow = impressionsLow * bench.ctrLow;
  const clicksHigh = impressionsHigh * bench.ctrHigh;

  const convLow = clicksLow * CONVERSION.displayRateLow;
  const convHigh = clicksHigh * CONVERSION.displayRateHigh;

  const forecast: Forecast = {
    basis,
    basisLabel: bench.label,
    assumedCpmNgn: { low: round(weightedLow), high: round(weightedHigh) },
    impressions: { low: round(impressionsLow), high: round(impressionsHigh) },
    clicks: { low: round(clicksLow), high: round(clicksHigh) },
    conversions: { low: round(convLow), high: round(convHigh) },
    costPerClickNgn: {
      low: clicksHigh > 0 ? round(input.budgetNgn / clicksHigh) : 0,
      high: clicksLow > 0 ? round(input.budgetNgn / clicksLow) : 0,
    },
    costPerConversionNgn: {
      low: convHigh > 0 ? round(input.budgetNgn / convHigh) : 0,
      high: convLow > 0 ? round(input.budgetNgn / convLow) : 0,
    },
    reachAtFrequency: {
      frequency: FREQUENCY.recallLiftAt,
      uniquePeople: {
        low: round(impressionsLow / FREQUENCY.recallLiftAt),
        high: round(impressionsHigh / FREQUENCY.recallLiftAt),
      },
    },
    source: bench.source,
  };

  // --- is this cheaper than what Meta delivers? ---------------------------
  // Craft's own results for this type of business when there are enough of them; otherwise the general Meta range.
  const cplLow = forecast.costPerConversionNgn.low;
  const cplHigh = forecast.costPerConversionNgn.high;
  const ref = compare
    ? { low: compare.lowNgn, high: compare.highNgn, what: `what ${compare.label} businesses actually paid per ${compare.per} on Meta (Craft's results, ${compare.campaigns} campaigns)` }
    : { low: CONVERSION.metaCplNgnLow, high: CONVERSION.metaCplNgnHigh, what: 'the general Nigerian Meta cost-per-lead range' };
  const range = `₦${ref.low.toLocaleString()}–₦${ref.high.toLocaleString()}`;
  let verdict: string;
  if (cplHigh <= ref.high && cplLow <= ref.low) {
    verdict = `Forecast cost per conversion of ₦${cplLow.toLocaleString()}–₦${cplHigh.toLocaleString()} is competitive with ${ref.what}, ${range}.`;
  } else if (cplLow > ref.high) {
    verdict = `Forecast cost per conversion of ₦${cplLow.toLocaleString()}–₦${cplHigh.toLocaleString()} is worse than ${ref.what}, ${range}, at every point in the range. Shift budget to Meta unless the objective is specifically open-web presence.`;
  } else {
    verdict = `Forecast cost per conversion of ₦${cplLow.toLocaleString()}–₦${cplHigh.toLocaleString()} straddles ${ref.what}, ${range}. Treat the open-web portion as a test, not a commitment.`;
  }

  const willImpressions = forecast.impressions.low >= SAMPLE_THRESHOLDS.impressionsToJudgePlacement;
  const willClicks = forecast.clicks.low >= SAMPLE_THRESHOLDS.clicksToJudgePlacement;

  if (!willImpressions) {
    warnings.push(
      `At the low end this budget delivers ~${forecast.impressions.low.toLocaleString()} impressions, under the ${SAMPLE_THRESHOLDS.impressionsToJudgePlacement.toLocaleString()} needed to judge a placement. The flight can detect fraud but cannot optimise.`,
    );
  }

  return {
    input,
    currency: config.currency,
    dailyBudgetNgn: round(input.budgetNgn / input.durationDays),
    allocations,
    forecast,
    benchmarkComparison: {
      metaCplNgn: { low: ref.low, high: ref.high },
      basis: ref.what,
      verdict,
    },
    sampleSizeCheck: {
      willReachImpressionThreshold: willImpressions,
      willReachClickThreshold: willClicks,
      thresholds: SAMPLE_THRESHOLDS,
      note: willImpressions && willClicks
        ? "Budget is sufficient to draw conclusions about placement quality."
        : "Budget answers 'is this real?' but not 'is this optimal?'. Do not re-cut creative on this sample.",
    },
    frequencyGuidance: {
      ...FREQUENCY,
      note: `Cap at ${FREQUENCY.recommendedDailyCap} impressions per person per day where the platform allows it. Direct-bought slots have no frequency control, which is a real disadvantage for repeat-exposure objectives.`,
    },
    warnings: fx?.source === 'fallback' ? [...warnings, fx.note] : warnings,
    fx: fx ?? { rate: usdNgn, market: usdNgn, marginPct: 0, source: 'fixed', asOf: null, note: `Fixed rate from settings: ₦${usdNgn.toLocaleString('en-NG')}.` },
    whatCraftDoes: [
      "Allocates budget across routes and forecasts the range",
      "Generates creative, sizes, UTMs and the tracking spec",
      "For direct publisher bookings only: holds the payment and releases it against measured delivery (when escrow is switched on)",
      "Audits delivery weekly against the right benchmark family",
    ],
    whatNeedsAHuman: [
      "Granting Craft access to the advertiser's own Google Ads, GA4 and GAM accounts",
      "Negotiating and signing any direct insertion order",
      "Verifying the publisher's company on the CAC register",
      "Sighting the live placement from an unfamiliar device",
    ],
  };
}

export const planSources = SOURCES;
