import { normaliseSite } from "./net.ts";
import { fetchAdsTxt, lookupSellersJson, type AdsTxtResult, type SellersJsonLookup } from "./adstxt.ts";
import { inspectPage, type PageInspection } from "./page.ts";
import { domainAge, type DomainAge } from "./domain.ts";
import { checkClaim, trafficEstimate, type ClaimCheck, type TrafficEstimate } from "./traffic.ts";
import { analyticsRedFlags, type ManualChecks } from "./manual.ts";
import {
  classify, deriveRoutes, killList, score, summarise, verdictFor,
  type SiteAssessment,
} from "./gating.ts";
import { buildChecklist, type ChecklistItem } from "./checklist.ts";
import { capabilities } from "./config.ts";

export type SiteReport = {
  input: string;
  domain: string;
  origin: string;
  generatedAt: string;
  capabilities: ReturnType<typeof capabilities>;
  adsTxt: AdsTxtResult;
  appAdsTxt?: AdsTxtResult;
  sellersJson: SellersJsonLookup[];
  page: PageInspection;
  domainAge: DomainAge;
  traffic: TrafficEstimate;
  trafficClaim: ClaimCheck | null;
  manualChecks: ManualChecks | null;
  assessment: SiteAssessment;
  checklist: ChecklistItem[];
};

export async function buildSiteReport(opts: {
  site: string;
  claimedMonthlyVisits?: number;
  /** Resolve the first N ads.txt exchange lines through sellers.json. */
  resolveSellers?: number;
  includeAppAdsTxt?: boolean;
  /** This business's recorded human checks for the site, if any. */
  manual?: ManualChecks | null;
}): Promise<SiteReport> {
  const { origin, hostname, apex } = normaliseSite(opts.site);

  const [adsTxt, page, age, traffic] = await Promise.all([
    fetchAdsTxt(origin, "ads.txt"),
    inspectPage(origin, "/"),
    domainAge(apex),
    trafficEstimate(hostname),
  ]);

  const appAdsTxt = opts.includeAppAdsTxt
    ? await fetchAdsTxt(origin, "app-ads.txt")
    : undefined;

  // Resolve a handful of seller IDs so "who is actually behind this line" is answered.
  const toResolve = adsTxt.sellers
    .filter((s) => s.recognisedExchange)
    .slice(0, Math.min(5, Math.max(0, opts.resolveSellers ?? 0)));
  const sellersJson = await Promise.all(
    toResolve.map((s) => lookupSellersJson(s.sellerDomain, s.publisherId)),
  );

  const manual = opts.manual ?? null;
  const claimed = opts.claimedMonthlyVisits ?? manual?.claimedMonthlyVisits;

  let trafficClaim: ClaimCheck | null = null;
  if (claimed !== undefined) {
    // A human-observed figure beats the API; use it when present.
    const effective: TrafficEstimate = manual?.observedMonthlyVisits
      ? { ...traffic, available: true, monthlyVisits: manual.observedMonthlyVisits,
          notes: [...traffic.notes, "Independent figure supplied manually."] }
      : traffic;
    trafficClaim = checkClaim(claimed, effective);
  }

  const { bucket, reason } = classify(hostname, adsTxt, page);
  const { score: qualityScore, factors } = score({
    adstxt: adsTxt, page, age, traffic, claim: trafficClaim, manual,
  });
  const kills = killList({ adstxt: adsTxt, age, claim: trafficClaim, manual, page });
  const { available, blocked } = deriveRoutes(bucket, adsTxt, page, qualityScore);
  const verdict = verdictFor(bucket, qualityScore, kills);

  const redFlags: string[] = [
    ...adsTxt.notes.filter((n) => /arbitrage|aggressive|HTML rather than/i.test(n)),
    ...page.notes.filter((n) => /made-for-advertising|No ad technology/i.test(n)),
    ...age.notes,
    ...analyticsRedFlags(manual),
  ];
  if (trafficClaim?.verdict === "overstated") redFlags.push(trafficClaim.note);
  // A sellers.json that could not be read says nothing about the site: it is an open question, not a warning sign.
  const unread = sellersJson.filter((s) => !s.found && s.notes.some((n) => /^Could not read|larger than|did not parse/.test(n)));
  for (const s of sellersJson) {
    if (unread.includes(s)) continue;
    if (!s.found || s.intermediary) redFlags.push(...s.notes);
  }

  const positives = factors.filter((f) => f.delta > 0).map((f) => `${f.factor}: ${f.detail}`);

  const openQuestions: string[] = [];
  if (!traffic.available && manual?.observedMonthlyVisits === undefined) {
    openQuestions.push(
      "Independent traffic estimate not obtained. Look the domain up in SimilarWeb or Semrush and record it with site_record_manual_checks.",
    );
  }
  if (unread.length) {
    openQuestions.push(`Could not read the sellers list of ${unread.map((s) => s.exchangeDomain).join(', ')} automatically, so who is behind those ads.txt lines is unconfirmed.`);
  }
  if (claimed === undefined) {
    openQuestions.push("Publisher's own traffic claim not captured — ask for it, then record it.");
  }
  if (manual?.analyticsAccessGranted === undefined && bucket === "direct_only") {
    openQuestions.push("Live GA4 access not yet requested. Required before any direct booking.");
  }
  if (manual?.acceptsThirdPartyAdTag === undefined && bucket === "direct_only") {
    openQuestions.push(
      "Not yet confirmed whether the publisher accepts a third-party ad tag. Ask before discussing price.",
    );
  }
  if (manual?.cacVerified === undefined && bucket === "direct_only") {
    openQuestions.push("Company not verified on the CAC public register.");
  }

  const assessmentBase: Omit<SiteAssessment, "summary"> = {
    domain: hostname,
    bucket,
    bucketReason: reason,
    verdict,
    qualityScore,
    scoreFactors: factors,
    availableRoutes: available,
    blockedRoutes: blocked,
    killListHits: kills,
    redFlags: [...new Set(redFlags)],
    positives,
    openQuestions,
  };

  const assessment: SiteAssessment = {
    ...assessmentBase,
    summary: summarise(assessmentBase),
  };

  return {
    input: opts.site,
    domain: hostname,
    origin,
    generatedAt: new Date().toISOString(),
    capabilities: capabilities(),
    adsTxt,
    ...(appAdsTxt ? { appAdsTxt } : {}),
    sellersJson,
    page,
    domainAge: age,
    traffic,
    trafficClaim,
    manualChecks: manual,
    assessment,
    checklist: buildChecklist({ adsTxt, page, age, traffic, claim: trafficClaim, manual, bucket }),
  };
}
