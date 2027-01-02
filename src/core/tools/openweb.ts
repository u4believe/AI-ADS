/**
 * Buying on open websites (Nigerian news sites, blogs, directories): is a site buyable, is its audience real, which
 * buying routes its ads.txt allows and at what cost, a media plan, creative brief and tracking plan, a weekly fraud
 * audit, and — for direct publisher bookings only — escrow released against measured delivery.
 * The checks and scoring come from the craft-ads-mcp design (see docs/open-web.md); here they run behind Craft's gate.
 */
import { DestinationError, DESTINATIONS } from '../openweb/destination.ts';
import { z } from 'zod';
import { benchmarkForBusiness } from '../adresults/benchmarks.ts';
import { learning } from '../services.ts';
import { defineTool, Refusal, type ToolContext } from '../gate.ts';
import { BUSINESS_TYPES } from '../interview.ts';
import { lookupSellersJson, fetchAdsTxt } from '../openweb/adstxt.ts';
import { auditCampaign } from '../openweb/audit.ts';
import { checklistSummary } from '../openweb/checklist.ts';
import { capabilities } from '../openweb/config.ts';
import { buildCreativeBrief } from '../openweb/creative.ts';
import { BENCHMARKS, CONVERSION, FREQUENCY, IVT, ROUTES, SAMPLE_THRESHOLDS, SIZES, SOURCES, VIEWABILITY, type FormatId, type RouteId } from '../openweb/data.ts';
import { createBooking, getBooking, listBookings, markFunded, refundBooking, releaseMilestone } from '../openweb/escrow.ts';
import { classify } from '../openweb/gating.ts';
import { BlockedAddress, normaliseSite } from '../openweb/net.ts';
import { inspectPage } from '../openweb/page.ts';
import { buildMediaPlan, type ComparisonBenchmark } from '../openweb/plan.ts';
import { usdNgn } from '../fx.ts';
import { buildSiteReport, type SiteReport } from '../openweb/report.ts';
import { getManualChecks, recordManualChecks, saveReport } from '../openweb/store.ts';
import { buildTrackingPlan } from '../openweb/tracking.ts';
import { profileOf } from './business.ts';

const ROUTE_IDS = Object.keys(ROUTES) as [RouteId, ...RouteId[]];
const FORMAT_IDS = Object.keys(BENCHMARKS) as [FormatId, ...FormatId[]];
const site = z.string().trim().min(3).max(300).describe('The website, e.g. "punchng.com" or "https://www.example.com.ng".');

/** A website the owner named, or a plain refusal (never a fetch) when it is not a public website. */
function siteOf(input: string) {
  try {
    return normaliseSite(input);
  } catch (err) {
    if (err instanceof BlockedAddress) throw new Refusal(err.message);
    throw err;
  }
}

/** What Craft's own imported results say a lead or order costs for this business's type, when reliable. */
async function comparisonFor(ctx: Pick<ToolContext, 'q' | 'caller'>): Promise<ComparisonBenchmark | null> {
  const p = await profileOf(ctx);
  const b = await benchmarkForBusiness(learning(), p.business_type as string | undefined, p.converts_where as string | undefined);
  if (!b?.costPerResult) return null;
  const label = BUSINESS_TYPES.find((t) => t.value === b.businessType)?.label.split(/[:,]/)[0].toLowerCase() ?? b.businessType;
  return { per: b.kindLabel, lowNgn: Math.round(b.costPerResult.low), highNgn: Math.round(b.costPerResult.high), typicalNgn: Math.round(b.costPerResult.median), campaigns: b.campaignsWithResults, label };
}

/** A report trimmed for an answer: every ads.txt line is kept in the stored report, the first 50 are returned. */
function trimmed(r: SiteReport) {
  return { ...r, adsTxt: { ...r.adsTxt, sellers: r.adsTxt.sellers.slice(0, 50), sellersShown: Math.min(50, r.adsTxt.sellers.length) } };
}

const ManualInput = z.object({
  site,
  claimed_monthly_visits: z.number().int().min(0).optional().describe('Monthly visits the publisher claims.'),
  observed_monthly_visits: z.number().int().min(0).optional().describe('Monthly visits you read in SimilarWeb or Semrush yourself.'),
  analytics_access: z.enum(['read_only_access', 'screen_share', 'refused', 'screenshot_only']).optional().describe('How you saw their analytics. Screenshots do not count.'),
  analytics_observations: z.object({
    direct_traffic_share: z.number().min(0).max(1).optional(), avg_session_seconds: z.number().min(0).optional(),
    bounce_rate: z.number().min(0).max(1).optional(), top_country_share: z.number().min(0).max(1).optional(), top_country: z.string().max(60).optional(),
  }).optional(),
  cac_verified: z.boolean().optional().describe('Company found on the CAC public register.'),
  account_name_matches: z.boolean().optional().describe('The payout account name matches the company that owns the site.'),
  rc_number: z.string().max(40).optional(),
  accepts_third_party_ad_tag: z.boolean().optional().describe('The publisher agreed in writing to serve your own ad tag.'),
  makegood_clause_agreed: z.boolean().optional(),
  live_placement_sighted_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('A day you saw the live ad from a device and network never used on that site.'),
  note: z.string().max(1000).optional(),
});

const AuditInput = z.object({
  site,
  format: z.enum(FORMAT_IDS).describe('The ad format, which picks the right CTR benchmark family.'),
  ad_server_impressions: z.number().int().min(0).describe('Impressions counted by YOUR ad server, not the publisher.'),
  ad_server_clicks: z.number().int().min(0),
  ga4_sessions: z.number().int().min(0).describe('GA4 sessions attributed to this placement’s UTMs.'),
  conversions: z.number().int().min(0),
  publisher_reported_impressions: z.number().int().min(0).optional(),
  viewable_impressions: z.number().int().min(0).optional(),
  second_pageview_sessions: z.number().int().min(0).optional(),
  avg_session_seconds: z.number().min(0).optional(),
  distinct_device_combos: z.number().int().min(0).optional(),
  clicks_by_hour: z.array(z.number().min(0)).length(24).optional().describe('24 numbers: clicks in each hour of the day.'),
  spend_ngn: z.number().min(0).optional(),
  flight_days: z.number().int().min(1).optional(),
  size: z.string().max(20).optional(),
  route_id: z.enum(ROUTE_IDS).optional(),
  booking_id: z.string().max(64).optional().describe('The direct booking this audit is for, so its stages can be released against it.'),
});

const actor = (ctx: ToolContext) => (ctx.caller.role === 'admin' ? 'admin (back office)' : ctx.caller.role === 'owner_ui' ? 'owner' : ctx.caller.role);

export const openWebTools = [
  defineTool({
    name: 'site_full_report',
    group: 'open_web',
    changes: true,
    description:
      'The main entry point for buying ads on a website. Reads its ads.txt (who is authorised to sell its ad space), inspects the homepage for ad technology and ad density, checks the domain’s age and traffic, and returns: whether it can be bought at all (open_programmatic, direct_only, gated, walled_garden), a 0–100 quality score with every factor, kill-list hits, the buying routes it allows with Nigerian prices, open questions, and the checklist. Saved for this business; payments use the latest one. Never estimates a missing figure.',
    input: z.object({
      site,
      claimed_monthly_visits: z.number().int().min(0).optional().describe('Monthly visits the publisher claims, to check against an independent estimate.'),
      resolve_sellers: z.number().int().min(0).max(5).default(3).describe('How many recognised-exchange lines to trace through sellers.json (each can be a large file).'),
      include_app_ads_txt: z.boolean().default(false),
    }),
    async prefetch(ctx, input) {
      const s = siteOf(input.site);
      const manual = await getManualChecks(ctx.q, ctx.caller.clientId, s.hostname);
      return buildSiteReport({ site: input.site, claimedMonthlyVisits: input.claimed_monthly_visits, resolveSellers: input.resolve_sellers, includeAppAdsTxt: input.include_app_ads_txt, manual });
    },
    async run(ctx, _input, report: SiteReport) {
      const id = await saveReport(ctx.q, ctx.caller.clientId, report);
      return { report_id: id, ...trimmed(report), checklistSummary: checklistSummary(report.checklist) };
    },
  }),

  defineTool({
    name: 'site_gate_check',
    group: 'open_web',
    changes: false,
    description: 'The fast check for screening a list of sites: ads.txt and homepage only. Says which bucket the site falls in (open_programmatic, direct_only, gated, walled_garden) and why. Use site_full_report before spending anything.',
    input: z.object({ site }),
    async prefetch(_ctx, input) {
      const s = siteOf(input.site);
      const [adsTxt, page] = await Promise.all([fetchAdsTxt(s.origin), inspectPage(s.origin, '/')]);
      const { bucket, reason } = classify(s.hostname, adsTxt, page);
      return { domain: s.hostname, bucket, reason, adsTxt: { present: adsTxt.present, counts: adsTxt.counts, notes: adsTxt.notes }, adTech: page.detected.map((d) => d.label), advertisePage: page.commerce.advertisePageUrl };
    },
    run: (_ctx, _input, result) => result,
  }),

  defineTool({
    name: 'site_record_manual_checks',
    group: 'open_web',
    changes: true,
    description: 'Records what a person found out that a machine cannot: the traffic the publisher claims and what SimilarWeb shows, whether live analytics were shown (screenshots do not count), CAC verification, whether they accept your ad tag, live placement sightings. Feeds the next site report, the kill list and the payment guardrails. Only for what a person actually verified.',
    input: ManualInput,
    async run(ctx, i) {
      const s = siteOf(i.site);
      const o = i.analytics_observations;
      return recordManualChecks(ctx.q, ctx.caller.clientId, s.hostname, {
        ...(i.claimed_monthly_visits !== undefined && { claimedMonthlyVisits: i.claimed_monthly_visits }),
        ...(i.observed_monthly_visits !== undefined && { observedMonthlyVisits: i.observed_monthly_visits }),
        ...(i.analytics_access && { analyticsAccessMethod: i.analytics_access, analyticsAccessGranted: ['read_only_access', 'screen_share'].includes(i.analytics_access) }),
        ...(o && { analyticsObservations: { directTrafficShare: o.direct_traffic_share, avgSessionSeconds: o.avg_session_seconds, bounceRate: o.bounce_rate, topCountryShare: o.top_country_share, topCountry: o.top_country } }),
        ...(i.cac_verified !== undefined && { cacVerified: i.cac_verified }),
        ...(i.account_name_matches !== undefined && { corporateAccountNameMatches: i.account_name_matches }),
        ...(i.rc_number && { rcNumber: i.rc_number }),
        ...(i.accepts_third_party_ad_tag !== undefined && { acceptsThirdPartyAdTag: i.accepts_third_party_ad_tag }),
        ...(i.makegood_clause_agreed !== undefined && { makegoodClauseAgreed: i.makegood_clause_agreed }),
        ...(i.live_placement_sighted_on && { livePlacementVerifiedAt: [i.live_placement_sighted_on] }),
        ...(i.note && { notes: [i.note] }),
      });
    },
  }),

  defineTool({
    name: 'site_resolve_seller',
    group: 'open_web',
    changes: false,
    description: 'Looks an ads.txt publisher ID up in that exchange’s sellers.json, to reveal the company behind the line and whether it is a reseller (INTERMEDIARY).',
    input: z.object({
      exchange_domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'must be a domain such as pubmatic.com'),
      publisher_id: z.string().trim().min(1).max(100),
    }),
    prefetch: (_ctx, i) => lookupSellersJson(i.exchange_domain, i.publisher_id),
    run: (_ctx, _i, result) => result,
  }),

  defineTool({
    name: 'buying_routes_catalog',
    group: 'open_web',
    changes: false,
    description: 'All nine ways to buy ad space, from Google Ads placements to direct publisher bookings, with Nigerian pricing, minimums, time to live, fraud exposure and risk rank (1 = no counterparty risk).',
    input: z.object({}),
    run: () => ({ routes: Object.values(ROUTES).sort((a, b) => a.riskRank - b.riskRank) }),
  }),

  defineTool({
    name: 'media_plan_build',
    group: 'open_web',
    changes: false,
    description: 'Splits a budget across buying routes for an objective and forecasts impressions, clicks, conversions and cost per conversion as ranges. Dollar prices are converted at the live dollar–naira rate plus a safety margin (the answer says which rate). Compares the forecast with what businesses of this type actually paid per result on Meta (Craft’s own results, when there are enough) and says whether the budget is large enough to judge placements or only to catch fraud.',
    input: z.object({
      budget_ngn: z.number().positive(),
      objective: z.enum(['awareness', 'traffic', 'leads', 'sales']),
      duration_days: z.number().int().positive().max(365),
      allocation_override: z.partialRecord(z.enum(ROUTE_IDS), z.number().min(0).max(1)).optional().describe('Your own split by route id; shares should add up to 1.'),
    }),
    // The rate may need a network fetch: done before the transaction opens.
    prefetch: (ctx) => usdNgn(ctx.q),
    async run(ctx, i, fx) {
      return buildMediaPlan({ budgetNgn: i.budget_ngn, objective: i.objective, durationDays: i.duration_days, ...(i.allocation_override && { allocationOverride: i.allocation_override }) }, await comparisonFor(ctx), fx);
    },
  }),

  defineTool({
    name: 'creative_brief_build',
    group: 'open_web',
    changes: false,
    description: 'A display creative brief: the recommended format, every banner size to produce with file-weight limits for Nigerian mobile data, headline and button options (starting with the hooks the owner starred in a Craft campaign, when one is given), a ready click-to-WhatsApp link, design direction and what not to do.',
    input: z.object({
      offer: z.string().trim().min(3).max(200).describe('What the ad sells, in a few words.'),
      price_ngn: z.number().positive().optional(),
      category: z.string().max(80).optional(),
      destination: z.object({
        kind: z.enum(DESTINATIONS).describe('whatsapp is a one-to-one chat; whatsapp_group is a group or channel invite link.'),
        whatsapp_number: z.string().regex(/^\+?[\d\s-]{8,20}$/).optional(),
        phone_number: z.string().regex(/^\+?[\d\s-]{8,20}$/).optional().describe('For call.'),
        url: z.string().trim().min(2).max(500).optional().describe('The link or @name for whatsapp_group, telegram, landing_page and instagram.'),
        prefilled_message: z.string().max(300).optional(),
      }),
      routes: z.array(z.enum(ROUTE_IDS)).optional(),
      tone: z.enum(['direct', 'warm', 'premium', 'urgent']).optional(),
      include_priority_three: z.boolean().optional(),
      campaign_id: z.string().max(64).optional().describe('A campaign of this business whose starred hooks should lead the headline options.'),
    }),
    async run(ctx, i) {
      const p = await profileOf(ctx);
      let hooks: string[] = [];
      if (i.campaign_id) {
        const rows = await ctx.q.all<{ text: string }>(
          'SELECT h.text FROM hooks h JOIN campaigns c ON c.id = h.campaign_id WHERE c.id = ? AND c.client_id = ? AND h.selected ORDER BY h.critic_score DESC NULLS LAST', [i.campaign_id, ctx.caller.clientId]);
        if (!rows.length && !(await ctx.q.one('SELECT 1 FROM campaigns WHERE id = ? AND client_id = ?', [i.campaign_id, ctx.caller.clientId]))) throw new Refusal(`No campaign ${i.campaign_id} for this business.`);
        hooks = rows.map((r) => r.text);
      }
      try {
        return buildCreativeBrief({
          businessName: String(p.business_name ?? 'Your business'), offer: i.offer, priceNgn: i.price_ngn, category: i.category, hooks,
          destination: { kind: i.destination.kind, whatsappNumber: i.destination.whatsapp_number, phoneNumber: i.destination.phone_number, url: i.destination.url, prefilledMessage: i.destination.prefilled_message },
          routes: i.routes, tone: i.tone, includePriorityThree: i.include_priority_three,
        });
      } catch (err) {
        if (err instanceof DestinationError) throw new Refusal(err.message);
        throw err;
      }
    },
  }),

  defineTool({
    name: 'tracking_plan_build',
    group: 'open_web',
    changes: false,
    description: 'Tracking for display ads: a unique tagged link per site, size and week, the ad-server tag to give the publisher (so you count the impressions, not them), GA4 conversion and engagement events including the second-pageview humanity check, and the weekly three-number audit.',
    input: z.object({
      campaign_name: z.string().trim().min(2).max(120),
      destination_url: z.string().url(),
      placements: z.array(z.object({ site: z.string().max(200), size: z.string().max(20), week: z.string().regex(/^\d{4}-W\d{2}$/).optional(), route_id: z.enum(ROUTE_IDS).optional() })).min(1).max(100),
      ga4_measurement_id: z.string().regex(/^G-[A-Z0-9]+$/).optional(),
    }),
    run: (_ctx, i) => buildTrackingPlan({
      campaignName: i.campaign_name, destinationUrl: i.destination_url, ga4MeasurementId: i.ga4_measurement_id,
      placements: i.placements.map((p) => ({ site: p.site, size: p.size, week: p.week, routeId: p.route_id })),
    }),
  }),

  defineTool({
    name: 'campaign_audit',
    group: 'open_web',
    changes: true,
    description: 'The weekly check that real people saw and clicked: compares your ad server’s impressions and clicks with GA4 sessions and conversions, and returns every fraud signal (click-to-session gap, implausible CTR, publisher over-reporting, zero conversions at volume, no second pageviews, flat hourly clicks, low viewability) with a verdict: healthy, watch, stop_buying or insufficient_data. Saved; a direct booking’s later stages are released against it.',
    input: AuditInput,
    async run(ctx, i) {
      const s = siteOf(i.site);
      if (i.booking_id && !(await ctx.q.one('SELECT 1 FROM open_web_bookings WHERE id = ? AND client_id = ? AND domain = ?', [i.booking_id, ctx.caller.clientId, s.hostname]))) {
        throw new Refusal(`No booking ${i.booking_id} for ${s.hostname} in this business.`);
      }
      const input = {
        placement: { site: s.hostname, size: i.size, routeId: i.route_id }, format: i.format,
        adServerImpressions: i.ad_server_impressions, adServerClicks: i.ad_server_clicks, ga4Sessions: i.ga4_sessions, conversions: i.conversions,
        publisherReportedImpressions: i.publisher_reported_impressions, viewableImpressions: i.viewable_impressions, secondPageviewSessions: i.second_pageview_sessions,
        avgSessionSeconds: i.avg_session_seconds, distinctDeviceCombos: i.distinct_device_combos, clicksByHour: i.clicks_by_hour, spendNgn: i.spend_ngn, flightDays: i.flight_days,
      };
      const cmp = await comparisonFor(ctx);
      const result = auditCampaign(input, cmp && { lowNgn: cmp.lowNgn, highNgn: cmp.highNgn, label: cmp.label });
      const row = await ctx.q.one<{ id: number }>('INSERT INTO open_web_audits (client_id, booking_id, domain, input, result, verdict) VALUES (?,?,?,?::jsonb,?::jsonb,?) RETURNING id',
        [ctx.caller.clientId, i.booking_id ?? null, s.hostname, input, result, result.verdict]);
      return { audit_id: row!.id, ...result };
    },
  }),

  defineTool({
    name: 'payment_intent_create',
    group: 'open_web',
    changes: true,
    description: 'Commits to a direct booking with a publisher, held in escrow and released in three stages (40/30/30) against measured delivery. Craft checks the guardrails from its own records — the latest site report’s score and checklist, whether this is the first booking with the publisher (₦50,000 and 7-day caps) — and blocks the booking if any fails. Only for direct publisher routes: platform routes are paid to the platform from the owner’s own account. Owner only.',
    input: z.object({
      site,
      route_id: z.enum(ROUTE_IDS),
      amount_ngn: z.number().positive(),
      term_days: z.number().int().positive().max(366),
      flight_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      committed_impressions: z.number().int().positive().optional().describe('The impression volume the publisher commits to; the later stages are measured against it.'),
      description: z.string().max(500).optional(),
    }),
    run: (ctx, i) => createBooking(ctx.q, {
      clientId: ctx.caller.clientId, domain: siteOf(i.site).hostname, routeId: i.route_id, amountNgn: i.amount_ngn, termDays: i.term_days,
      flightStart: i.flight_start, committedImpressions: i.committed_impressions, description: i.description, actor: actor(ctx),
    }),
  }),

  defineTool({
    name: 'payment_mark_funded',
    group: 'open_web',
    changes: true,
    description: 'Marks a booking as funded once the payment provider has confirmed the money arrived. Back office only.',
    input: z.object({ booking_id: z.string().max(64), provider_ref: z.string().trim().min(4).max(120) }),
    run: (ctx, i) => markFunded(ctx.q, { clientId: ctx.caller.clientId, bookingId: i.booking_id, providerRef: i.provider_ref, actor: actor(ctx) }),
  }),

  defineTool({
    name: 'payment_release_milestone',
    group: 'open_web',
    changes: true,
    description: 'Releases one stage of a held booking, in order, only against measured evidence: tag_live needs your ad server’s impressions and first-impression day (within 48 hours of the flight start); mid_flight_delivery and final_delivery need a campaign_audit recorded for the booking (40% and 100% of committed impressions, no stop_buying, publisher over-reporting under 1.25x, two live sightings). Back office only.',
    input: z.object({
      booking_id: z.string().max(64),
      milestone_id: z.enum(['tag_live', 'mid_flight_delivery', 'final_delivery']),
      evidence: z.object({
        ad_server_impressions: z.number().int().min(0).optional(),
        first_impression_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        audit_id: z.number().int().positive().optional(),
        note: z.string().trim().min(10).max(1000).describe('What was checked, for the record.'),
      }),
    }),
    run: (ctx, i) => releaseMilestone(ctx.q, { clientId: ctx.caller.clientId, bookingId: i.booking_id, milestoneId: i.milestone_id, evidence: i.evidence, actor: actor(ctx) }),
  }),

  defineTool({
    name: 'payment_refund',
    group: 'open_web',
    changes: true,
    description: 'Forfeits every stage not yet released and returns that money to the owner, or cancels a booking that was never funded. Back office only.',
    input: z.object({ booking_id: z.string().max(64), reason: z.string().trim().min(10).max(1000) }),
    run: (ctx, i) => refundBooking(ctx.q, { clientId: ctx.caller.clientId, bookingId: i.booking_id, reason: i.reason, actor: actor(ctx) }),
  }),

  defineTool({
    name: 'payment_intent_get',
    group: 'open_web',
    changes: false,
    description: 'One direct booking with its stages, balance and full history; or, without an id, this business’s bookings.',
    input: z.object({ booking_id: z.string().max(64).optional() }),
    run: async (ctx, i) => (i.booking_id ? getBooking(ctx.q, ctx.caller.clientId, i.booking_id) : { bookings: await listBookings(ctx.q, ctx.caller.clientId) }),
  }),

  defineTool({
    name: 'benchmarks_get',
    group: 'open_web',
    changes: false,
    description: 'The open-web reference figures with their sources: CTR by format (and the level above which a CTR is a fraud signal), viewability, invalid traffic, conversion rates, sample-size thresholds, frequency, banner sizes. Review quarterly.',
    input: z.object({}),
    run: () => ({ benchmarks: BENCHMARKS, viewability: VIEWABILITY, invalidTraffic: IVT, conversion: CONVERSION, sampleThresholds: SAMPLE_THRESHOLDS, frequency: FREQUENCY, sizes: SIZES, sources: SOURCES }),
  }),

  defineTool({
    name: 'open_web_capabilities',
    group: 'open_web',
    changes: false,
    description: 'What this deployment can check by itself (ads.txt, page, domain age, traffic estimate if a provider is set up, escrow if switched on), and what can never be automated.',
    input: z.object({}),
    run: () => capabilities(),
  }),
];
