import { VIEWABILITY } from "./data.ts";

export type TrackingInput = {
  campaignName: string;
  destinationUrl: string;
  placements: Array<{
    site: string;
    size: string;
    /** ISO week label, so weekly comparisons stay separable. */
    week?: string;
    routeId?: string;
  }>;
  /** Advertiser's GA4 measurement ID, if known. Spec only; no API call. */
  ga4MeasurementId?: string;
};

export type TaggedPlacement = {
  site: string;
  size: string;
  week: string;
  utm: {
    source: string;
    medium: string;
    campaign: string;
    content: string;
    term?: string;
  };
  trackedUrl: string;
};

export type TrackingPlan = {
  campaignName: string;
  placements: TaggedPlacement[];
  adServer: {
    recommendation: string;
    tagType: string;
    whyNotAnImage: string;
    clickMacro: string;
    cacheBuster: string;
    instructions: string[];
  };
  ga4: {
    measurementId: string | null;
    conversionEvents: Array<{ name: string; trigger: string; parameters: Record<string, string> }>;
    engagementEvents: Array<{ name: string; trigger: string; why: string }>;
    instructions: string[];
  };
  viewability: {
    standard: string;
    benchmark: string;
    howToMeasure: string[];
  };
  weeklyReviewQuery: {
    description: string;
    compare: string[];
    divergenceRule: string;
  };
  ownedBy: { craft: string[]; advertiser: string[]; publisher: string[] };
};

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function isoWeek(d = new Date()): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function buildTrackingPlan(input: TrackingInput): TrackingPlan {
  const campaign = slug(input.campaignName);
  const defaultWeek = isoWeek();

  const placements: TaggedPlacement[] = input.placements.map((p) => {
    const week = p.week ?? defaultWeek;
    const utm = {
      source: slug(p.site),
      medium: "display",
      campaign,
      content: `${slug(p.size)}-${week}`,
      ...(p.routeId ? { term: slug(p.routeId) } : {}),
    };

    let trackedUrl: string;
    try {
      const u = new URL(input.destinationUrl);
      u.searchParams.set("utm_source", utm.source);
      u.searchParams.set("utm_medium", utm.medium);
      u.searchParams.set("utm_campaign", utm.campaign);
      u.searchParams.set("utm_content", utm.content);
      if (utm.term) u.searchParams.set("utm_term", utm.term);
      trackedUrl = u.toString();
    } catch {
      trackedUrl = input.destinationUrl;
    }

    return { site: p.site, size: p.size, week, utm, trackedUrl };
  });

  return {
    campaignName: input.campaignName,
    placements,
    adServer: {
      recommendation:
        "Serve every placement through your own Google Ad Manager instance, free tier. Hand the publisher a tag, never a file.",
      tagType: "GPT or a standard third-party JavaScript/iframe tag from GAM",
      whyNotAnImage:
        "A JPG handed to a publisher means their server counts the impressions and their report is the only record. A tag means you count them. This single step removes most direct-deal exposure.",
      clickMacro: "%%CLICK_URL_UNESC%%",
      cacheBuster: "%%CACHEBUSTER%%",
      instructions: [
        "Create one GAM ad unit per site, so reporting separates cleanly.",
        "Create one line item per placement size with the flight dates from the insertion order.",
        "Generate the third-party tag and send that to the publisher.",
        "Confirm impressions begin registering in GAM within two hours of the flight start. Silence means the tag was never installed.",
        "Reconcile GAM impressions against the publisher's claimed delivery at the end of every week.",
      ],
    },
    ga4: {
      measurementId: input.ga4MeasurementId ?? null,
      conversionEvents: [
        {
          name: "whatsapp_click",
          trigger: "Click on any wa.me or api.whatsapp.com link",
          parameters: { link_url: "{{Click URL}}", utm_source: "{{utm_source}}", utm_content: "{{utm_content}}" },
        },
        {
          name: "generate_lead",
          trigger: "Form submit or WhatsApp conversation started",
          parameters: { value: "estimated_lead_value", currency: "NGN" },
        },
        {
          name: "phone_click",
          trigger: "Click on any tel: link",
          parameters: { link_url: "{{Click URL}}" },
        },
      ],
      engagementEvents: [
        { name: "scroll_50", trigger: "User scrolls past 50% of the page", why: "Bots rarely scroll." },
        { name: "engaged_15s", trigger: "15 seconds of active time on page", why: "Separates a reader from a bounce." },
        { name: "second_pageview", trigger: "Second page in the same session", why: "The strongest cheap humanity signal — bots rarely produce it." },
      ],
      instructions: [
        "Mark whatsapp_click and generate_lead as conversions in GA4.",
        "Add utm_content as a custom dimension so per-size reporting works.",
        "Build one exploration comparing sessions, engaged sessions and conversions by utm_source.",
        "Craft supplies this spec; creating the events requires access to the advertiser's own GA4 property.",
      ],
    },
    viewability: {
      standard: VIEWABILITY.standard,
      benchmark: `Global average ${(VIEWABILITY.globalAverage * 100).toFixed(0)}%; good is ${(VIEWABILITY.good * 100).toFixed(0)}%+; investigate below ${(VIEWABILITY.alarmBelow * 100).toFixed(0)}%.`,
      howToMeasure: [
        "Google Ads reports it free as Active View.",
        "GAM reports it on your own served impressions.",
        "On a direct booking with no tag accepted, viewability is unmeasurable — assume half your impressions were never seen and price accordingly.",
      ],
    },
    weeklyReviewQuery: {
      description: "The three-number audit. Run it every week of every flight.",
      compare: [
        "Ad server clicks (GAM)",
        "GA4 sessions attributed to that utm_source and utm_content",
        "Conversions attributed to the same",
      ],
      divergenceRule:
        "Losing more than about 30% between ad server clicks and GA4 sessions warrants investigation. Losing 80% means the clicks were never people. Feed the figures to campaign_audit for the full verdict.",
    },
    ownedBy: {
      craft: [
        "Generating the UTM matrix and the event spec",
        "Running the weekly three-number audit",
        "Flagging divergence and recommending stop/renew",
      ],
      advertiser: [
        "Granting Craft access to their Google Ads, GA4 and GAM accounts",
        "Creating the GA4 conversion events",
      ],
      publisher: [
        "Installing the third-party ad tag",
        "Reporting viewability where they are able to",
      ],
    },
  };
}
