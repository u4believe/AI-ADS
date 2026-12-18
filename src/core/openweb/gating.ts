import { ROUTES, type Route, type RouteId } from "./data.ts";
import type { AdsTxtResult } from "./adstxt.ts";
import type { PageInspection } from "./page.ts";
import type { DomainAge } from "./domain.ts";
import type { TrafficEstimate, ClaimCheck } from "./traffic.ts";
import { analyticsRedFlags, type ManualChecks } from "./manual.ts";
import { config } from "./config.ts";

export type Bucket = "open_programmatic" | "direct_only" | "gated" | "walled_garden";

export type Verdict =
  | "buy_recommended"
  | "buy_with_guardrails"
  | "direct_only_verify_first"
  | "avoid"
  | "cannot_buy";

export type ScoreFactor = {
  factor: string;
  delta: number;
  detail: string;
};

export type SiteAssessment = {
  domain: string;
  bucket: Bucket;
  bucketReason: string;
  verdict: Verdict;
  qualityScore: number;
  scoreFactors: ScoreFactor[];
  availableRoutes: Route[];
  blockedRoutes: Array<{ route: RouteId; why: string }>;
  killListHits: string[];
  redFlags: string[];
  positives: string[];
  openQuestions: string[];
  /** One-paragraph analyst read, for display in Craft's UI. */
  summary: string;
};

const WALLED_GARDENS = [
  "facebook.com", "instagram.com", "tiktok.com", "youtube.com",
  "linkedin.com", "x.com", "twitter.com", "snapchat.com", "whatsapp.com",
];

export function classify(
  domain: string,
  adstxt: AdsTxtResult,
  page: PageInspection,
): { bucket: Bucket; reason: string } {
  if (WALLED_GARDENS.some((w) => domain === w || domain.endsWith(`.${w}`))) {
    return {
      bucket: "walled_garden",
      reason:
        "This is a walled garden. No third-party ad slot exists and there is no ads.txt to read — the only way in is the platform's own ad system.",
    };
  }

  const programmaticTech = page.detected.filter((d) => d.impliesProgrammatic);
  const aggressiveTech = page.detected.filter((d) => d.tier === "aggressive");

  if (adstxt.present && adstxt.counts.recognisedExchanges > 0) {
    return {
      bucket: "open_programmatic",
      reason: `Publishes ${adstxt.kind} with ${adstxt.counts.total} seller line(s) across ${adstxt.counts.distinctSellerDomains} seller domain(s), ${adstxt.counts.recognisedExchanges} of them recognised exchanges. Buyable through a DSP or Google Ads without contacting anyone.`,
    };
  }

  if (adstxt.present && adstxt.counts.total > 0) {
    return {
      bucket: "open_programmatic",
      reason: `Publishes ${adstxt.kind} with ${adstxt.counts.total} seller line(s), though none match a recognised exchange. Programmatic demand exists but through unfamiliar intermediaries — resolve each via sellers.json before buying.`,
    };
  }

  if (programmaticTech.length > 0) {
    return {
      bucket: "direct_only",
      reason: `No ${adstxt.kind} published, but ${programmaticTech.map((d) => d.label).join(", ")} detected on the page. Inventory exists; the absent ads.txt means you cannot reliably reach it programmatically. Direct booking is the route.`,
    };
  }

  if (aggressiveTech.length > 0) {
    return {
      bucket: "direct_only",
      reason: `Only aggressive networks detected (${aggressiveTech.map((d) => d.label).join(", ")}). This inventory is popunder and interstitial demand, not standard display. Not recommended at any price.`,
    };
  }

  if (page.commerce.advertisePageUrl) {
    return {
      bucket: "direct_only",
      reason: `No ad technology detected, but an advertising or media-kit page exists at ${page.commerce.advertisePageUrl}. The site likely sells placements and sponsored content manually.`,
    };
  }

  if (!page.fetched) {
    return {
      bucket: "gated",
      reason:
        "Could not inspect the page and no ads.txt is published, so buyability is unestablished rather than ruled out. Retry, or check the site manually.",
    };
  }

  return {
    bucket: "gated",
    reason:
      "No ads.txt, no ad technology in the markup, and no advertising page. There is no display inventory here to buy.",
  };
}

export function score(args: {
  adstxt: AdsTxtResult;
  page: PageInspection;
  age: DomainAge;
  traffic: TrafficEstimate;
  claim: ClaimCheck | null;
  manual: ManualChecks | null;
}): { score: number; factors: ScoreFactor[] } {
  const { adstxt, page, age, claim, manual } = args;
  const factors: ScoreFactor[] = [];
  let total = 50;

  const add = (factor: string, delta: number, detail: string) => {
    factors.push({ factor, delta, detail });
    total += delta;
  };

  // --- ads.txt posture ----------------------------------------------------
  if (adstxt.present) {
    add("ads.txt published", +10, `${adstxt.counts.total} seller lines found.`);
    if (adstxt.counts.direct > 0) {
      add("DIRECT seller lines", +10, `${adstxt.counts.direct} DIRECT line(s) — sells its own inventory.`);
    }
    if (adstxt.counts.recognisedExchanges >= 3) {
      add("Multiple recognised exchanges", +8, `${adstxt.counts.recognisedExchanges} known exchanges authorised.`);
    }
    if (adstxt.resellerArbitrageSignature) {
      add("Reseller-only ads.txt", -30, "RESELLER lines with no DIRECT entry — arbitrage signature.");
    }
    if (adstxt.counts.aggressiveNetworks > 0) {
      add("Aggressive networks authorised", -15, `${adstxt.counts.aggressiveNetworks} popunder/push network(s) in ads.txt.`);
    }
  } else {
    add("No ads.txt", -10, "Cannot verify who is authorised to sell this inventory.");
  }

  // --- page posture -------------------------------------------------------
  const mainstream = page.detected.filter((d) => d.tier === "mainstream" || d.tier === "header_bidding");
  const managed = page.detected.filter((d) => d.tier === "managed");
  const aggressive = page.detected.filter((d) => d.tier === "aggressive");

  if (mainstream.length > 0) {
    add("Mainstream ad stack", +10, mainstream.map((d) => d.label).join(", "));
  }
  if (managed.length > 0) {
    add("Managed ad partner", +6, `${managed.map((d) => d.label).join(", ")} vets its publishers.`);
  }
  if (aggressive.length > 0) {
    add("Aggressive ad formats", -25, aggressive.map((d) => d.label).join(", "));
  }

  const wps = page.content.wordsPerEstimatedSlot;
  if (wps !== null) {
    if (wps < 100) add("Ad density", -20, `~${wps} words per ad slot — built for impressions, not readers.`);
    else if (wps < 250) add("Ad density", -8, `~${wps} words per ad slot — heavy but not extreme.`);
    else add("Ad density", +6, `~${wps} words per ad slot — reasonable content-to-ad ratio.`);
  }

  if (page.fetched) {
    if (page.content.hasBylineSignal) add("Author bylines", +4, "Articles carry author attribution.");
    else add("No bylines", -6, "No author attribution found — common on scraped or generated content.");

    if (page.content.hasAboutPageLink && page.content.hasContactPageLink) {
      add("About and contact pages", +4, "Site identifies itself and is reachable.");
    } else {
      add("Missing about/contact", -8, "No about or contact route found.");
    }
  }

  if (page.consent.tcfDetected || page.consent.cmpDetected) {
    add("Consent framework", +3, "A CMP is present — indicates a maintained, compliance-aware setup.");
  }

  // --- domain age ---------------------------------------------------------
  if (age.available && age.ageDays !== null) {
    if (age.ageDays < 180) add("Domain under 6 months", -30, `Registered ${age.registeredAt}.`);
    else if (age.ageDays < 365) add("Domain under 12 months", -15, `Registered ${age.registeredAt}.`);
    else if (age.ageDays > 365 * 5) add("Established domain", +10, `Registered ${age.registeredAt}.`);
    else add("Domain age acceptable", +5, `Registered ${age.registeredAt}.`);
  }

  // --- traffic claim ------------------------------------------------------
  if (claim) {
    if (claim.verdict === "overstated") {
      add("Traffic claim overstated", -35, claim.note);
    } else if (claim.verdict === "within_tolerance") {
      add("Traffic claim verified", +12, claim.note);
    } else {
      add("Traffic unverified", -5, claim.note);
    }
  }

  // --- human checks -------------------------------------------------------
  if (manual) {
    if (manual.analyticsAccessGranted && manual.analyticsAccessMethod !== "screenshot_only") {
      add("Live analytics seen", +12, `Verified via ${manual.analyticsAccessMethod}.`);
    }
    if (manual.analyticsAccessMethod === "refused") {
      add("Analytics access refused", -35, "Publisher would not show live analytics.");
    }
    if (manual.analyticsAccessMethod === "screenshot_only") {
      add("Screenshots only", -20, "Screenshots are not evidence of traffic.");
    }
    if (manual.acceptsThirdPartyAdTag === true) {
      add("Accepts third-party ad tag", +15, "You can serve and count your own impressions.");
    }
    if (manual.acceptsThirdPartyAdTag === false) {
      add("Refuses third-party ad tag", -40, "Refusing to be measured. Walk away.");
    }
    if (manual.cacVerified && manual.corporateAccountNameMatches) {
      add("Corporate identity verified", +8, `CAC verified${manual.rcNumber ? `, RC ${manual.rcNumber}` : ""}.`);
    }
    if (manual.corporateAccountNameMatches === false) {
      add("Account name mismatch", -30, "Payment account does not match the site owner.");
    }
    if (manual.makegoodClauseAgreed) {
      add("Makegood clause agreed", +5, "Underdelivery is contractually remedied.");
    }
    for (const flag of analyticsRedFlags(manual)) {
      if (!factors.some((f) => f.detail === flag)) {
        add("Analytics red flag", -10, flag);
      }
    }
  }

  return { score: Math.max(0, Math.min(100, Math.round(total))), factors };
}

export function killList(args: {
  adstxt: AdsTxtResult;
  age: DomainAge;
  claim: ClaimCheck | null;
  manual: ManualChecks | null;
  page: PageInspection;
}): string[] {
  const hits: string[] = [];
  const { adstxt, age, claim, manual, page } = args;

  if (manual?.acceptsThirdPartyAdTag === false) {
    hits.push("Won't accept your ad tag");
  }
  if (manual?.analyticsAccessMethod === "refused") {
    hits.push("Won't give live analytics access");
  }
  if (manual?.corporateAccountNameMatches === false) {
    hits.push("Payment account does not match the site owner");
  }
  if (claim?.verdict === "overstated") {
    hits.push(`Traffic claim is ${claim.ratio}x the independent estimate (tolerance ${claim.toleranceRatio}x)`);
  }
  if (age.available && age.ageDays !== null && age.ageDays < 180) {
    hits.push("Domain under six months old");
  }
  if (adstxt.resellerArbitrageSignature) {
    hits.push("ads.txt shows pure reseller arbitrage");
  }
  if (page.detected.some((d) => d.tier === "aggressive")) {
    hits.push("Runs aggressive popunder/push formats");
  }
  return hits;
}

export function deriveRoutes(
  bucket: Bucket,
  adstxt: AdsTxtResult,
  page: PageInspection,
  qualityScore: number,
): { available: Route[]; blocked: Array<{ route: RouteId; why: string }> } {
  const available: Route[] = [];
  const blocked: Array<{ route: RouteId; why: string }> = [];

  if (bucket === "walled_garden") {
    available.push(ROUTES.walled_garden);
    for (const id of Object.keys(ROUTES) as RouteId[]) {
      if (id !== "walled_garden") {
        blocked.push({ route: id, why: "No third-party inventory exists on a walled garden." });
      }
    }
    return { available, blocked };
  }

  if (bucket === "gated") {
    for (const id of Object.keys(ROUTES) as RouteId[]) {
      blocked.push({ route: id, why: "No display inventory detected on this site." });
    }
    return { available, blocked };
  }

  // Only the ways this site itself accepts, from its own records: its ads.txt (who may sell its space) and its pages
  // (ad tech running, an advertise page or media kit). Platforms that never sell this site's space (Meta, TikTok,
  // YouTube; Google audience targeting, which buys people across many sites) are not ways to buy it.
  const hasGoogleSeller = adstxt.sellers.some(
    (s) => s.sellerDomain === "google.com" || s.sellerDomain === "doubleclick.net",
  );
  const hasGoogleTech = page.detected.some((d) => d.id === "gam" || d.id === "adsense");
  const exchanges = adstxt.sellers.filter((s) => s.recognisedExchange);
  const directExchangeLines = exchanges.some((s) => s.relationship === "DIRECT");
  const sellsItself = Boolean(page.commerce.advertisePageUrl || page.commerce.mediaKitUrl);

  if (hasGoogleSeller || hasGoogleTech) {
    available.push(ROUTES.google_ads_placement);
  } else {
    blocked.push({
      route: "google_ads_placement",
      why: "No Google seller line in ads.txt and no Google ad tech on the page — the site is probably not in Google's network. Test the domain in placement targeting to confirm.",
    });
  }

  if (exchanges.length > 0) {
    available.push(ROUTES.dsp_open_exchange);
  } else {
    blocked.push({
      route: "dsp_open_exchange",
      why: "No recognised exchange authorised in ads.txt, so there is no open-RTB path to this inventory.",
    });
  }

  // A private or guaranteed deal needs the site to agree one: it must sell through an exchange as the direct seller
  // and show that it sells its own space.
  if (directExchangeLines && sellsItself) {
    available.push(ROUTES.pmp_deal, ROUTES.programmatic_guaranteed);
  } else if (exchanges.length > 0) {
    for (const id of ["pmp_deal", "programmatic_guaranteed"] as RouteId[]) {
      blocked.push({
        route: id,
        why: directExchangeLines
          ? "A deal needs the site to agree one, and it shows no sign of selling its own space (no advertise page or media kit)."
          : "The site is only resold through exchanges (no DIRECT line in ads.txt), so there is no seller of its own to agree a deal with.",
      });
    }
  }

  if (bucket === "direct_only" || sellsItself) {
    const route = qualityScore >= 60 ? ROUTES.direct_established : ROUTES.direct_small;
    available.push(route);
    if (sellsItself) available.push(ROUTES.sponsored_content);
    else blocked.push({ route: "sponsored_content", why: "No advertise page or media kit found, so there is no sign the site sells sponsored articles. Ask the owner." });
  } else {
    blocked.push({ route: "direct_small", why: "No sign the site sells its own space (no advertise page or media kit); it sells through ad exchanges." });
  }

  if (qualityScore < config.minDirectQualityScore) {
    const directIds: RouteId[] = ["direct_small", "direct_established", "sponsored_content"];
    for (const id of directIds) {
      const idx = available.findIndex((r) => r.id === id);
      if (idx < 0) continue;
      available.splice(idx, 1);
      blocked.push({
        route: id,
        why: `Quality score ${qualityScore} is below the direct-booking floor of ${config.minDirectQualityScore}. Craft will not route money to this publisher.`,
      });
    }
  }

  const seen = new Set<RouteId>();
  const deduped = available.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  deduped.sort((a, b) => a.riskRank - b.riskRank);

  return { available: deduped, blocked };
}

export function verdictFor(
  bucket: Bucket,
  qualityScore: number,
  kills: string[],
): Verdict {
  if (bucket === "gated") return "cannot_buy";
  if (kills.length > 0) return "avoid";
  if (bucket === "walled_garden") return "buy_recommended";
  if (qualityScore >= 70) return bucket === "open_programmatic" ? "buy_recommended" : "direct_only_verify_first";
  if (qualityScore >= config.minDirectQualityScore) return "buy_with_guardrails";
  return "avoid";
}

export function summarise(a: Omit<SiteAssessment, "summary">): string {
  const parts: string[] = [];

  const verdictLine: Record<Verdict, string> = {
    buy_recommended: `${a.domain} is worth buying.`,
    buy_with_guardrails: `${a.domain} is buyable but only with guardrails.`,
    direct_only_verify_first: `${a.domain} can be bought direct, but not before the human checks are done.`,
    avoid: `Do not buy ${a.domain}.`,
    cannot_buy: `${a.domain} cannot be bought — there is no inventory here.`,
  };
  parts.push(verdictLine[a.verdict]);
  parts.push(a.bucketReason);

  if (a.killListHits.length > 0) {
    parts.push(`Kill-list hits: ${a.killListHits.join("; ")}.`);
  }
  if (a.verdict !== "cannot_buy" && a.availableRoutes.length > 0) {
    parts.push(
      `Cheapest safe route: ${a.availableRoutes[0]!.label} at ${a.availableRoutes[0]!.pricing}.`,
    );
  }
  parts.push(`Quality score ${a.qualityScore}/100.`);
  if (a.openQuestions.length > 0) {
    parts.push(`Still unanswered: ${a.openQuestions.length} check(s).`);
  }

  return parts.join(" ");
}
