import type { AdsTxtResult } from "./adstxt.ts";
import type { PageInspection } from "./page.ts";
import type { DomainAge } from "./domain.ts";
import type { TrafficEstimate, ClaimCheck } from "./traffic.ts";
import type { ManualChecks } from "./manual.ts";
import type { Bucket } from "./gating.ts";

export type ChecklistStatus = "pass" | "fail" | "pending" | "not_applicable";

export type ChecklistItem = {
  id: string;
  phase: "before_payment" | "before_flight" | "during_and_after";
  label: string;
  status: ChecklistStatus;
  /** Who can complete this: Craft does it, or a person must. */
  owner: "craft" | "human" | "advertiser_platform";
  detail: string;
  /** Blocks payment release when failed or pending. */
  blocking: boolean;
};

export function buildChecklist(args: {
  adsTxt: AdsTxtResult;
  page: PageInspection;
  age: DomainAge;
  traffic: TrafficEstimate;
  claim: ClaimCheck | null;
  manual: ManualChecks | null;
  bucket: Bucket;
}): ChecklistItem[] {
  const { adsTxt, page, age, traffic, claim, manual, bucket } = args;
  const isDirect = bucket === "direct_only";
  const items: ChecklistItem[] = [];

  const push = (i: ChecklistItem) => items.push(i);
  const tri = (v: boolean | undefined, pass: ChecklistStatus = "pass"): ChecklistStatus =>
    v === undefined ? "pending" : v ? pass : "fail";

  // ---------------- before payment ----------------
  push({
    id: "ads_txt_read",
    phase: "before_payment",
    label: "Loaded ads.txt and read the seller lines",
    status: adsTxt.present ? "pass" : adsTxt.status === 0 ? "pending" : "fail",
    owner: "craft",
    detail: adsTxt.present
      ? `${adsTxt.counts.total} seller lines; ${adsTxt.counts.direct} DIRECT, ${adsTxt.counts.reseller} RESELLER.`
      : `No ads.txt at ${adsTxt.url}.`,
    blocking: false,
  });

  push({
    id: "traffic_independent",
    phase: "before_payment",
    label: "Independent traffic estimate within 3x of the claim",
    status:
      claim === null
        ? "pending"
        : claim.verdict === "within_tolerance"
          ? "pass"
          : claim.verdict === "overstated"
            ? "fail"
            : "pending",
    owner: traffic.available ? "craft" : "human",
    detail: claim?.note ?? traffic.manualInstruction ?? "Awaiting both the claim and an independent estimate.",
    blocking: isDirect,
  });

  push({
    id: "analytics_live",
    phase: "before_payment",
    label: "Seen live GA4 — read-only access or screen-share, not a screenshot",
    status:
      manual?.analyticsAccessMethod === undefined
        ? "pending"
        : manual.analyticsAccessMethod === "read_only_access" || manual.analyticsAccessMethod === "screen_share"
          ? "pass"
          : "fail",
    owner: "human",
    detail: manual?.analyticsAccessMethod
      ? `Method recorded: ${manual.analyticsAccessMethod}.`
      : "Request read-only GA4 access. A refusal ends the conversation.",
    blocking: isDirect,
  });

  push({
    id: "domain_age",
    phase: "before_payment",
    label: "Domain age checked",
    status: age.available
      ? age.ageDays !== null && age.ageDays < 180
        ? "fail"
        : "pass"
      : "pending",
    owner: "craft",
    detail: age.available
      ? `Registered ${age.registeredAt} (${age.ageMonths} months).`
      : age.notes[0] ?? "RDAP unavailable for this TLD; check registry WHOIS manually.",
    blocking: false,
  });

  push({
    id: "slot_density",
    phase: "before_payment",
    label: "Ad slot density inspected against content volume",
    status: page.fetched
      ? page.content.wordsPerEstimatedSlot === null
        ? "pending"
        : page.content.wordsPerEstimatedSlot < 100
          ? "fail"
          : "pass"
      : "pending",
    owner: "craft",
    detail: page.content.wordsPerEstimatedSlot === null
      ? "No ad slots detected in server-rendered HTML."
      : `~${page.content.wordsPerEstimatedSlot} words per estimated slot (${page.slotSignals.estimatedSlots} slots, ${page.content.wordCount} words).`,
    blocking: false,
  });

  push({
    id: "cac_verified",
    phase: "before_payment",
    label: "Company verified on CAC, account name matches the site owner",
    status: manual?.cacVerified === undefined && manual?.corporateAccountNameMatches === undefined
      ? "pending"
      : manual?.cacVerified && manual?.corporateAccountNameMatches
        ? "pass"
        : "fail",
    owner: "human",
    detail: manual?.rcNumber
      ? `RC ${manual.rcNumber} recorded.`
      : "Search the CAC public register and confirm the payout account name matches.",
    blocking: isDirect,
  });

  push({
    id: "third_party_tag",
    phase: "before_payment",
    label: "Publisher agreed to accept a third-party ad tag",
    status: tri(manual?.acceptsThirdPartyAdTag),
    owner: "human",
    detail:
      manual?.acceptsThirdPartyAdTag === false
        ? "Refused. This is the single most important red flag — do not proceed."
        : "Ask before discussing price. Without this you cannot count your own impressions.",
    blocking: isDirect,
  });

  push({
    id: "makegood",
    phase: "before_payment",
    label: "Makegood clause agreed in writing",
    status: tri(manual?.makegoodClauseAgreed),
    owner: "human",
    detail: "Underdelivery must be remedied by extended flight or added inventory at no cost.",
    blocking: false,
  });

  push({
    id: "smallest_booking",
    phase: "before_payment",
    label: "First booking is the shortest and cheapest option available",
    status: "pending",
    owner: "craft",
    detail: "Enforced automatically at payment time by the first-booking guardrail.",
    blocking: isDirect,
  });

  // ---------------- before flight ----------------
  push({
    id: "creative_sizes",
    phase: "before_flight",
    label: "Creative produced in all priority sizes, each under 50KB",
    status: "pending",
    owner: "craft",
    detail: "Generate with creative_brief_build, then confirm file weights.",
    blocking: false,
  });

  push({
    id: "own_ad_server",
    phase: "before_flight",
    label: "Own ad tag serving through Google Ad Manager",
    status: "pending",
    owner: "advertiser_platform",
    detail: "Requires the advertiser's own GAM account. Craft supplies the tag spec; trafficking happens in GAM.",
    blocking: isDirect,
  });

  push({
    id: "utms",
    phase: "before_flight",
    label: "Unique UTM set per site, size and week",
    status: "pending",
    owner: "craft",
    detail: "Generate with tracking_plan_build.",
    blocking: false,
  });

  push({
    id: "ga4_events",
    phase: "before_flight",
    label: "GA4 conversion events defined and firing",
    status: "pending",
    owner: "advertiser_platform",
    detail: "Requires the advertiser's GA4 property. Craft supplies the event spec.",
    blocking: false,
  });

  push({
    id: "viewability_reporting",
    phase: "before_flight",
    label: "Active View viewability reporting enabled",
    status: "pending",
    owner: "advertiser_platform",
    detail: "Free in Google Ads. Not available on direct bookings unless the publisher reports it.",
    blocking: false,
  });

  push({
    id: "whatsapp_destination",
    phase: "before_flight",
    label: "Destination is click-to-WhatsApp, tested on mobile data",
    status: "pending",
    owner: "human",
    detail: "Highest-leverage conversion decision for a Nigerian SME. Test on a real device.",
    blocking: false,
  });

  // ---------------- during and after ----------------
  push({
    id: "live_placement_check",
    phase: "during_and_after",
    label: "Live placement verified from a device and network never used on that site",
    status:
      manual?.livePlacementVerifiedAt === undefined
        ? "pending"
        : manual.livePlacementVerifiedAt.length >= 1
          ? "pass"
          : "pending",
    owner: "human",
    detail:
      `Verified ${manual?.livePlacementVerifiedAt?.length ?? 0} time(s). Some publishers serve the paid creative only to the advertiser's own IP, so checking from your office proves nothing.`,
    blocking: false,
  });

  push({
    id: "live_placement_recheck",
    phase: "during_and_after",
    label: "Re-verified on two random later days",
    status:
      (manual?.livePlacementVerifiedAt?.length ?? 0) >= 3 ? "pass" : "pending",
    owner: "human",
    detail: "Rotation out of a paid exclusive slot is the common cheat.",
    blocking: false,
  });

  push({
    id: "three_number_audit",
    phase: "during_and_after",
    label: "Ad server clicks, GA4 sessions and conversions compared",
    status: "pending",
    owner: "craft",
    detail: "Run campaign_audit weekly. Divergence means broken or fraudulent, and both mean stop buying.",
    blocking: true,
  });

  push({
    id: "ctr_benchmark",
    phase: "during_and_after",
    label: "CTR compared against the correct benchmark family",
    status: "pending",
    owner: "craft",
    detail: "campaign_audit selects the family. An abnormally high CTR is a fraud signal, not a win.",
    blocking: false,
  });

  push({
    id: "decision_recorded",
    phase: "during_and_after",
    label: "Decision recorded: renew, renegotiate, or stop",
    status: "pending",
    owner: "human",
    detail: "Record against the booking so the next buy inherits the judgement.",
    blocking: false,
  });

  return items;
}

export function checklistSummary(items: ChecklistItem[]) {
  const by = (s: ChecklistStatus) => items.filter((i) => i.status === s).length;
  const blockingFailures = items.filter((i) => i.blocking && i.status === "fail");
  const blockingPending = items.filter((i) => i.blocking && i.status === "pending");
  return {
    total: items.length,
    pass: by("pass"),
    fail: by("fail"),
    pending: by("pending"),
    notApplicable: by("not_applicable"),
    blockingFailures: blockingFailures.map((i) => i.id),
    blockingPending: blockingPending.map((i) => i.id),
    clearedForPayment: blockingFailures.length === 0,
  };
}
