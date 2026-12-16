import {
  BENCHMARKS, IVT, SAMPLE_THRESHOLDS, VIEWABILITY, type FormatId,
} from "./data.ts";

export type AuditInput = {
  placement: { site: string; size?: string; routeId?: string };
  format: FormatId;
  /** Impressions as counted by YOUR ad server, not the publisher's. */
  adServerImpressions: number;
  adServerClicks: number;
  /** Sessions in GA4 attributed to this placement's UTMs. */
  ga4Sessions: number;
  conversions: number;
  /** Optional, when available. */
  publisherReportedImpressions?: number;
  viewableImpressions?: number;
  engagedSessions?: number;
  secondPageviewSessions?: number;
  avgSessionSeconds?: number;
  distinctDeviceCombos?: number;
  /** 24 numbers, clicks per hour of day. Flat distribution is a bot signal. */
  clicksByHour?: number[];
  spendNgn?: number;
  flightDays?: number;
};

export type Signal = {
  id: string;
  severity: "critical" | "warning" | "info";
  fired: boolean;
  label: string;
  detail: string;
};

export type AuditResult = {
  placement: AuditInput["placement"];
  metrics: {
    ctr: number | null;
    ctrBenchmark: { low: number; high: number; good: number; suspicious: number; label: string };
    clickToSessionRetention: number | null;
    conversionRatePerClick: number | null;
    conversionRatePerSession: number | null;
    viewabilityRate: number | null;
    publisherOverreportRatio: number | null;
    costPerClickNgn: number | null;
    costPerConversionNgn: number | null;
    secondPageviewRate: number | null;
  };
  signals: Signal[];
  sampleSize: {
    sufficientForPlacementJudgement: boolean;
    sufficientForCreativeJudgement: boolean;
    note: string;
  };
  verdict: "healthy" | "watch" | "stop_buying" | "insufficient_data";
  recommendation: string;
  humanChecksStillNeeded: string[];
};

function pct(n: number): string {
  return `${(n * 100).toFixed(2)}%`;
}

export function auditCampaign(input: AuditInput, compare?: { lowNgn: number; highNgn: number; label: string } | null): AuditResult {
  const bench = BENCHMARKS[input.format];
  const signals: Signal[] = [];

  const ctr = input.adServerImpressions > 0 ? input.adServerClicks / input.adServerImpressions : null;
  const retention = input.adServerClicks > 0 ? input.ga4Sessions / input.adServerClicks : null;
  const cvrClick = input.adServerClicks > 0 ? input.conversions / input.adServerClicks : null;
  const cvrSession = input.ga4Sessions > 0 ? input.conversions / input.ga4Sessions : null;
  const viewability =
    input.viewableImpressions !== undefined && input.adServerImpressions > 0
      ? input.viewableImpressions / input.adServerImpressions
      : null;
  const overreport =
    input.publisherReportedImpressions !== undefined && input.adServerImpressions > 0
      ? input.publisherReportedImpressions / input.adServerImpressions
      : null;
  const secondPv =
    input.secondPageviewSessions !== undefined && input.ga4Sessions > 0
      ? input.secondPageviewSessions / input.ga4Sessions
      : null;

  const add = (s: Signal) => signals.push(s);

  // --- the click-to-session gap -------------------------------------------
  add({
    id: "click_session_gap",
    severity: retention !== null && retention < 0.20 ? "critical" : "warning",
    fired: retention !== null && retention < 0.70,
    label: "Click-to-session gap",
    detail:
      retention === null
        ? "No clicks recorded, so the gap cannot be computed."
        : retention < 0.20
          ? `Only ${pct(retention)} of ad server clicks became GA4 sessions. Losing over 80% means the clicks were never people.`
          : retention < 0.70
            ? `${pct(retention)} of clicks became sessions. Beyond ~30% loss warrants investigation.`
            : `${pct(retention)} of clicks became sessions — within normal loss from fast back-buttons and blocked tracking.`,
  });

  // --- CTR above benchmark is a fraud signal, not a win -------------------
  add({
    id: "ctr_suspicious",
    severity: "critical",
    fired: ctr !== null && ctr > bench.ctrSuspicious,
    label: "CTR implausibly high",
    detail:
      ctr === null
        ? "No impressions recorded."
          : ctr > bench.ctrSuspicious
            ? `CTR of ${pct(ctr)} exceeds the ${pct(bench.ctrSuspicious)} plausibility ceiling for ${bench.label}. This is mechanical click generation, not outperformance. Pause rather than scale.`
            : `CTR of ${pct(ctr)} is within the plausible band for ${bench.label}.`,
  });

  add({
    id: "ctr_underperforming",
    severity: "info",
    fired: ctr !== null && ctr < bench.ctrLow,
    label: "CTR below benchmark",
    detail:
      ctr === null
        ? "No impressions recorded."
        : ctr < bench.ctrLow
          ? `CTR of ${pct(ctr)} is below the ${pct(bench.ctrLow)} floor for ${bench.label}. Creative or placement problem, not necessarily fraud.`
          : `CTR of ${pct(ctr)} meets the benchmark floor.`,
  });

  // --- conversions ---------------------------------------------------------
  add({
    id: "zero_conversions_at_volume",
    severity: "critical",
    fired: input.conversions === 0 && input.adServerClicks >= 500,
    label: "Clicks with no conversions",
    detail:
      input.conversions === 0 && input.adServerClicks >= 500
        ? `${input.adServerClicks} clicks produced zero conversions. At this volume the clicks are not people, or the destination is broken. Check the destination first, then stop buying.`
        : "Conversion volume is consistent with the click volume.",
  });

  // --- publisher over-reporting -------------------------------------------
  add({
    id: "publisher_overreport",
    severity: "critical",
    fired: overreport !== null && overreport > 1.25,
    label: "Publisher over-reporting delivery",
    detail:
      overreport === null
        ? "No publisher-reported figure supplied, so no comparison was made."
        : overreport > 1.25
          ? `Publisher reports ${overreport.toFixed(2)}x your ad server's impression count. Invoke the makegood clause and do not renew.`
          : `Publisher's count is ${overreport.toFixed(2)}x yours — within reconciliation tolerance.`,
  });

  // --- viewability ---------------------------------------------------------
  add({
    id: "low_viewability",
    severity: viewability !== null && viewability < VIEWABILITY.alarmBelow ? "critical" : "warning",
    fired: viewability !== null && viewability < VIEWABILITY.good,
    label: "Viewability below target",
    detail:
      viewability === null
        ? "Viewability not measured. On a direct booking with no tag accepted this is unmeasurable — assume half."
        : `Viewability of ${pct(viewability)} against a ${pct(VIEWABILITY.good)} target and a ${pct(VIEWABILITY.globalAverage)} global average.`,
  });

  // --- behavioural humanity signals ---------------------------------------
  add({
    id: "zero_duration_sessions",
    severity: "warning",
    fired: input.avgSessionSeconds !== undefined && input.avgSessionSeconds < 10,
    label: "Zero-duration sessions",
    detail:
      input.avgSessionSeconds === undefined
        ? "Average session duration not supplied."
        : input.avgSessionSeconds < 10
          ? `Average session of ${input.avgSessionSeconds}s is under the 10s floor.`
          : `Average session of ${input.avgSessionSeconds}s is above the floor.`,
  });

  add({
    id: "no_second_pageview",
    severity: "warning",
    fired: secondPv !== null && secondPv < 0.05,
    label: "No second pageviews",
    detail:
      secondPv === null
        ? "Second-pageview data not supplied."
        : secondPv < 0.05
          ? `Only ${pct(secondPv)} of sessions produced a second pageview. Bots rarely produce one; this is a strong non-human signal.`
          : `${pct(secondPv)} of sessions produced a second pageview.`,
  });

  add({
    id: "low_device_diversity",
    severity: "warning",
    fired:
      input.distinctDeviceCombos !== undefined &&
      input.adServerClicks > 200 &&
      input.distinctDeviceCombos < 10,
    label: "Low device diversity",
    detail:
      input.distinctDeviceCombos === undefined
        ? "Device diversity not supplied."
        : `${input.distinctDeviceCombos} distinct device/browser combinations across ${input.adServerClicks} clicks.`,
  });

  // --- unnatural timing ----------------------------------------------------
  let flatness: number | null = null;
  if (input.clicksByHour && input.clicksByHour.length === 24) {
    const total = input.clicksByHour.reduce((a, b) => a + b, 0);
    if (total > 0) {
      const mean = total / 24;
      const variance =
        input.clicksByHour.reduce((acc, v) => acc + (v - mean) ** 2, 0) / 24;
      const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
      flatness = Number(cv.toFixed(3));
    }
  }
  add({
    id: "flat_hourly_distribution",
    severity: "warning",
    fired: flatness !== null && flatness < 0.25,
    label: "Unnatural click timing",
    detail:
      flatness === null
        ? "Hourly click distribution not supplied."
        : flatness < 0.25
          ? `Clicks are distributed almost evenly across all 24 hours (coefficient of variation ${flatness}). Human traffic has daily rhythm.`
          : `Hourly distribution shows normal daily rhythm (coefficient of variation ${flatness}).`,
  });

  // --- sample size ---------------------------------------------------------
  const enoughPlacement =
    input.adServerImpressions >= SAMPLE_THRESHOLDS.impressionsToJudgePlacement ||
    input.adServerClicks >= SAMPLE_THRESHOLDS.clicksToJudgePlacement;
  const enoughCreative = input.conversions >= SAMPLE_THRESHOLDS.conversionsToJudgeCreative;

  // --- verdict -------------------------------------------------------------
  const criticals = signals.filter((s) => s.fired && s.severity === "critical");
  const warnings = signals.filter((s) => s.fired && s.severity === "warning");

  let verdict: AuditResult["verdict"];
  let recommendation: string;

  if (criticals.length > 0) {
    verdict = "stop_buying";
    recommendation = `Stop buying this placement. ${criticals.length} critical signal(s) fired: ${criticals
      .map((c) => c.label)
      .join(", ")}. ${
      overreport !== null && overreport > 1.25
        ? "Invoke the makegood clause before the next invoice."
        : "Do not renew, and do not accept a discount as a remedy."
    }`;
  } else if (!enoughPlacement) {
    verdict = "insufficient_data";
    recommendation = `Keep running but do not judge yet. ${input.adServerImpressions.toLocaleString()} impressions and ${input.adServerClicks.toLocaleString()} clicks are below the ${SAMPLE_THRESHOLDS.impressionsToJudgePlacement.toLocaleString()}/${SAMPLE_THRESHOLDS.clicksToJudgePlacement.toLocaleString()} thresholds. No fraud signals have fired, which is the useful finding at this volume.`;
  } else if (warnings.length >= 2) {
    verdict = "watch";
    recommendation = `Hold at current spend and re-audit next week. Warnings: ${warnings
      .map((w) => w.label)
      .join(", ")}. Do not increase budget while two or more are live.`;
  } else {
    verdict = "healthy";
    recommendation = enoughCreative
      ? "Placement is performing within benchmark and has enough conversions to optimise creative against."
      : `Placement is healthy. ${input.conversions} conversions is below the ${SAMPLE_THRESHOLDS.conversionsToJudgeCreative} needed to judge creative, so scale spend before re-cutting creative.`;
  }

  return {
    placement: input.placement,
    metrics: {
      ctr,
      ctrBenchmark: {
        low: bench.ctrLow, high: bench.ctrHigh, good: bench.ctrGood,
        suspicious: bench.ctrSuspicious, label: bench.label,
      },
      clickToSessionRetention: retention,
      conversionRatePerClick: cvrClick,
      conversionRatePerSession: cvrSession,
      viewabilityRate: viewability,
      publisherOverreportRatio: overreport,
      costPerClickNgn:
        input.spendNgn !== undefined && input.adServerClicks > 0
          ? Math.round(input.spendNgn / input.adServerClicks)
          : null,
      costPerConversionNgn:
        input.spendNgn !== undefined && input.conversions > 0
          ? Math.round(input.spendNgn / input.conversions)
          : null,
      secondPageviewRate: secondPv,
    },
    signals,
    sampleSize: {
      sufficientForPlacementJudgement: enoughPlacement,
      sufficientForCreativeJudgement: enoughCreative,
      note: enoughPlacement
        ? "Volume is sufficient to judge this placement."
        : "Volume answers 'is this real?' but not 'is this optimal?'.",
    },
    verdict,
    recommendation,
    humanChecksStillNeeded: [
      "Sight the live placement from a device and network never used on that site",
      "Confirm the position matches what the insertion order specified",
      compare
        ? `Compare cost per conversion against what ${compare.label} businesses actually paid on Meta, ₦${compare.lowNgn.toLocaleString()}–₦${compare.highNgn.toLocaleString()}, before renewing`
        : `Compare cost per conversion against the Meta benchmark of ₦${(500).toLocaleString()}–₦${(5000).toLocaleString()} before renewing`,
    ],
  };
}

export const ivtReference = IVT;
