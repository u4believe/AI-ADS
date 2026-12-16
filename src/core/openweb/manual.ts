/**
 * Store for checks a machine cannot perform: live GA4 access, the publisher's
 * stated traffic, CAC verification, the sighting of the live placement.
 *
 * These exist because the payment guardrails depend on them. A direct booking
 * is refused until the human checks are recorded — that is the whole point.
 * Stored per business in Postgres (see store.ts): one business's checks are never another's.
 */

export type ManualChecks = {
  domain: string;
  /** Monthly visits the publisher claims. */
  claimedMonthlyVisits?: number;
  /** Monthly visits read from SimilarWeb/Semrush by a human. */
  observedMonthlyVisits?: number;
  /** Live GA4 seen, by read-only access or screen-share. Screenshots don't count. */
  analyticsAccessGranted?: boolean;
  analyticsAccessMethod?: "read_only_access" | "screen_share" | "refused" | "screenshot_only";
  /** Observations from inside their analytics. */
  analyticsObservations?: {
    directTrafficShare?: number;
    avgSessionSeconds?: number;
    bounceRate?: number;
    topCountryShare?: number;
    topCountry?: string;
  };
  /** Company verified on the CAC public register, account name matches. */
  cacVerified?: boolean;
  corporateAccountNameMatches?: boolean;
  rcNumber?: string;
  /** Publisher agreed in writing to accept a third-party ad tag. */
  acceptsThirdPartyAdTag?: boolean;
  /** Makegood clause agreed. */
  makegoodClauseAgreed?: boolean;
  /** Live placement sighted from an unfamiliar device/network. */
  livePlacementVerifiedAt?: string[];
  /** Free-text, surfaced in the report. */
  notes?: string[];
  updatedAt: string;
};

/** Signals drawn from the human-supplied analytics numbers. */
export function analyticsRedFlags(checks: ManualChecks | null): string[] {
  const flags: string[] = [];
  if (!checks) return flags;

  if (checks.analyticsAccessMethod === "refused") {
    flags.push("Publisher refused analytics access. This alone ends the conversation.");
  }
  if (checks.analyticsAccessMethod === "screenshot_only") {
    flags.push("Only screenshots offered. Screenshots are not evidence; require a live view.");
  }
  if (checks.acceptsThirdPartyAdTag === false) {
    flags.push(
      "Publisher will not accept a third-party ad tag. The most important single red flag — they are refusing to be measured.",
    );
  }

  const obs = checks.analyticsObservations;
  if (obs) {
    if (obs.directTrafficShare !== undefined && obs.directTrafficShare > 0.40) {
      flags.push(
        `Direct traffic is ${(obs.directTrafficShare * 100).toFixed(0)}% of sessions, above the 40% bot threshold.`,
      );
    }
    if (obs.avgSessionSeconds !== undefined && obs.avgSessionSeconds < 10) {
      flags.push(`Average session is ${obs.avgSessionSeconds}s, under the 10s floor.`);
    }
    if (obs.bounceRate !== undefined && obs.bounceRate > 0.90) {
      flags.push(`Bounce rate is ${(obs.bounceRate * 100).toFixed(0)}%, above 90%.`);
    }
    if (obs.bounceRate !== undefined && obs.bounceRate < 0.20) {
      flags.push(
        `Bounce rate is ${(obs.bounceRate * 100).toFixed(0)}%, implausibly low — usually broken or doubled tracking.`,
      );
    }
    if (obs.topCountryShare !== undefined && obs.topCountry && obs.topCountryShare > 0.50) {
      flags.push(
        `${(obs.topCountryShare * 100).toFixed(0)}% of sessions come from ${obs.topCountry} — confirm this matches the audience being sold.`,
      );
    }
  }

  return flags;
}
