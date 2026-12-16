/**
 * Direct publisher bookings held in escrow. The protections are enforced here, when money is committed and
 * released, from Craft's own records — never from what the caller says:
 *   - the site's quality score and checklist come from this business's latest site report;
 *   - "first booking with this publisher" comes from Craft's booking history;
 *   - each release needs measured figures for its stage (ad-server impressions, a recorded audit, sightings).
 * Platform routes (Google, Meta, TikTok) are not held: the owner pays the platform directly, as everywhere in Craft.
 *
 * It records and enforces; it does not move money. Collection and payout go through a licensed provider, and holding
 * funds for publishers is a regulated activity in Nigeria: AIADS_ESCROW_ENABLED stays off until that is settled.
 */
import { randomUUID } from 'node:crypto';
import type { Q } from '../db.ts';
import { Refusal } from '../gate.ts';
import { ACCOUNTS, post } from '../ledger.ts';
import { checklistSummary, type ChecklistItem } from './checklist.ts';
import { config } from './config.ts';
import { ROUTES, type RouteId } from './data.ts';
import { getManualChecks, latestReport } from './store.ts';

/** A site report older than this is too old to commit money on. */
export const REPORT_MAX_AGE_DAYS = 30;

/**
 * The checklist items a person completes before money moves, and which can actually pass. The checklist's other
 * blocking items are proven by each stage's own evidence instead (the ad server serving, the recorded audits).
 */
export const HUMAN_CHECKS_BEFORE_RELEASE = ['traffic_independent', 'analytics_live', 'cac_verified', 'third_party_tag'];

const MILESTONES = [
  { id: 'tag_live', label: 'Ad tag installed and serving', share: 40,
    condition: "Your own ad server counts impressions from this placement within 48 hours of the flight start." },
  { id: 'mid_flight_delivery', label: 'Mid-flight delivery on track', share: 30,
    condition: 'A recorded audit after the flight start shows ad-server impressions of at least 40% of the committed volume, with a verdict other than stop_buying.' },
  { id: 'final_delivery', label: 'Delivery completed and reconciled', share: 30,
    condition: 'A recorded audit shows the committed impressions delivered by your ad server, the publisher over-reporting by less than 1.25x, and the live placement sighted at least twice from an unfamiliar network.' },
] as const;

export interface Guardrails { passed: boolean; blocks: string[]; warnings: string[]; appliedCaps: { firstBookingMaxNgn: number; firstBookingMaxDays: number; minDirectQualityScore: number } }

const naira = (kobo: number) => `₦${Math.round(kobo / 100).toLocaleString('en-NG')}`;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function event(q: Q, bookingId: string, name: string, detail: string, actor: string) {
  await q.run('INSERT INTO open_web_booking_events (booking_id, event, detail, actor) VALUES (?,?,?,?)', [bookingId, name, detail, actor]);
}

export async function createBooking(q: Q, a: {
  clientId: string; domain: string; routeId: RouteId; amountNgn: number; termDays: number; flightStart: string;
  committedImpressions?: number | null; description?: string | null; actor: string;
}) {
  if (!config.escrowEnabled) {
    throw new Refusal('Direct publisher bookings are switched off on this platform until the escrow licensing position is settled (AIADS_ESCROW_ENABLED).');
  }
  const route = ROUTES[a.routeId];
  if (!route) throw new Refusal(`Unknown route "${a.routeId}".`);
  if (route.payee !== 'publisher') {
    throw new Refusal(`${route.label} is paid to the platform by you directly, from your own account. Craft never holds money for platform routes; escrow exists only for direct bookings with a publisher.`);
  }
  const report = await latestReport(q, a.clientId, a.domain, REPORT_MAX_AGE_DAYS);
  // A publisher has proven itself only once a booking with it delivered in full; held or refunded bookings don't count.
  const firstWithPublisher = !(await q.one("SELECT 1 FROM open_web_bookings WHERE domain = ? AND status = 'released'", [a.domain]));

  const blocks: string[] = [];
  const warnings: string[] = [];
  const amountKobo = Math.round(a.amountNgn * 100);
  if (amountKobo <= 0) blocks.push('The amount must be positive.');
  if (firstWithPublisher) {
    if (a.amountNgn > config.firstBookingMaxNgn) blocks.push(`First booking with this publisher is ₦${a.amountNgn.toLocaleString('en-NG')}, above the ₦${config.firstBookingMaxNgn.toLocaleString('en-NG')} cap. The first booking must be the smallest option available.`);
    if (a.termDays > config.firstBookingMaxDays) blocks.push(`First booking term is ${a.termDays} days, above the ${config.firstBookingMaxDays}-day cap. Test for one week before committing to a month.`);
  }
  if (!report) blocks.push(`No check of ${a.domain} in the last ${REPORT_MAX_AGE_DAYS} days. Check the site again before committing money.`);
  else {
    if (report.quality_score < config.minDirectQualityScore) blocks.push(`Site quality score ${report.quality_score} is below the direct-booking floor of ${config.minDirectQualityScore}.`);
    const available: string[] = (report.report.assessment?.availableRoutes ?? []).map((r: { id: string }) => r.id);
    if (!available.includes(a.routeId)) blocks.push(`The latest site report does not list ${route.label} as available for ${a.domain}.`);
    for (const k of report.report.assessment?.killListHits ?? []) blocks.push(`Kill-list hit: ${k}.`);
    const checklist = (report.report.checklist ?? []) as ChecklistItem[];
    // Messages name each check as the owner sees it on the checklist, not by its internal id.
    const label = (id: string) => checklist.find((c) => c.id === id)?.label ?? id.replace(/_/g, ' ');
    const failed = new Set(checklistSummary(checklist).blockingFailures);
    for (const id of failed) blocks.push(`Failed check: ${label(id)}.`);
    // Any direct booking needs the human checks, whatever kind of site it is: a failed one blocks, a missing one warns.
    for (const id of HUMAN_CHECKS_BEFORE_RELEASE) {
      const status = checklist.find((c) => c.id === id)?.status ?? 'pending';
      if (status === 'fail' && !failed.has(id)) blocks.push(`Failed check: ${label(id)}.`);
      else if (status !== 'pass') warnings.push(`Not checked yet: ${label(id)}. The money can be held, but no payment to the website until it passes.`);
    }
  }
  if (!a.committedImpressions) warnings.push('No promised impressions recorded: the halfway and final payments are measured against them, so they cannot be released without it.');
  const guardrails: Guardrails = {
    passed: blocks.length === 0, blocks, warnings,
    appliedCaps: { firstBookingMaxNgn: config.firstBookingMaxNgn, firstBookingMaxDays: config.firstBookingMaxDays, minDirectQualityScore: config.minDirectQualityScore },
  };

  const id = `bk_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await q.run(
    `INSERT INTO open_web_bookings (id, client_id, domain, route_id, amount_kobo, term_days, flight_start, committed_impressions, first_with_publisher, quality_score, site_report_id, guardrails, status, description)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?,?)`,
    [id, a.clientId, a.domain, a.routeId, Math.max(1, amountKobo), a.termDays, a.flightStart, a.committedImpressions ?? null, firstWithPublisher,
      report?.quality_score ?? null, report?.id ?? null, guardrails, guardrails.passed ? 'awaiting_funding' : 'blocked', a.description ?? null]);
  // 40/30/30 in kobo, with any rounding remainder on the last stage so the stages always add up to the booking.
  let allotted = 0;
  for (const [i, m] of MILESTONES.entries()) {
    const amount = i === MILESTONES.length - 1 ? amountKobo - allotted : Math.floor((amountKobo * m.share) / 100);
    allotted += amount;
    await q.run('INSERT INTO open_web_milestones (booking_id, id, position, label, share_pct, amount_kobo, condition, status) VALUES (?,?,?,?,?,?,?,?)',
      [id, m.id, i + 1, m.label, m.share, amount, m.condition, 'pending']);
  }
  await event(q, id, 'created', guardrails.passed
    ? `${route.label} on ${a.domain} for ${naira(amountKobo)}, ${a.termDays} days from ${a.flightStart}. Awaiting funding.`
    : `Blocked: ${blocks.join(' ')}`, a.actor);
  return getBooking(q, a.clientId, id);
}

async function mustGet(q: Q, clientId: string, id: string) {
  const b = await q.one<any>(`SELECT *, to_char(flight_start, 'YYYY-MM-DD') AS flight_start FROM open_web_bookings WHERE id = ? AND client_id = ? FOR UPDATE`, [id, clientId]);
  if (!b) throw new Refusal(`No booking ${id} for this business.`);
  return b;
}

export async function getBooking(q: Q, clientId: string, id: string) {
  const b = await q.one<any>(`SELECT id, domain, route_id, amount_kobo, term_days, to_char(flight_start, 'YYYY-MM-DD') AS flight_start, committed_impressions,
       first_with_publisher, quality_score, guardrails, status, provider_ref, description, created_at, updated_at
     FROM open_web_bookings WHERE id = ? AND client_id = ?`, [id, clientId]);
  if (!b) throw new Refusal(`No booking ${id} for this business.`);
  const milestones = await q.all<any>('SELECT id, label, share_pct, amount_kobo, condition, status, evidence, decided_by, decided_at FROM open_web_milestones WHERE booking_id = ? ORDER BY position', [id]);
  const events = await q.all('SELECT event, detail, actor, at FROM open_web_booking_events WHERE booking_id = ? ORDER BY id', [id]);
  const sum = (s: string) => milestones.filter((m) => m.status === s).reduce((n, m) => n + Number(m.amount_kobo), 0);
  const funded = ['held', 'partially_released', 'released', 'refunded'].includes(b.status);
  return {
    ...b, amount_ngn: Number(b.amount_kobo) / 100, route_label: ROUTES[b.route_id as RouteId]?.label ?? b.route_id,
    balance_ngn: { held: funded && b.status !== 'refunded' ? sum('pending') / 100 : 0, released: sum('released') / 100, refunded: b.status === 'refunded' ? sum('forfeited') / 100 : 0 },
    milestones: milestones.map((m) => ({ ...m, amount_ngn: Number(m.amount_kobo) / 100 })), events,
  };
}

export async function listBookings(q: Q, clientId: string) {
  return q.all(`SELECT id, domain, route_id, amount_kobo / 100 AS amount_ngn, status, to_char(flight_start, 'YYYY-MM-DD') AS flight_start, created_at
                FROM open_web_bookings WHERE client_id = ? ORDER BY created_at DESC LIMIT 100`, [clientId]);
}

/** The provider has confirmed the money arrived: the booking is now held. */
export async function markFunded(q: Q, a: { clientId: string; bookingId: string; providerRef: string; actor: string }) {
  if (!config.escrowEnabled) throw new Refusal('Escrow is switched off on this platform (AIADS_ESCROW_ENABLED).');
  const b = await mustGet(q, a.clientId, a.bookingId);
  if (b.status === 'blocked') throw new Refusal(`Booking ${b.id} is blocked and cannot be funded. Clear these first: ${(b.guardrails.blocks ?? []).join(' ')}`);
  if (b.status !== 'awaiting_funding') throw new Refusal(`Booking ${b.id} is ${b.status}, not awaiting funding.`);
  if (await q.one('SELECT 1 FROM open_web_bookings WHERE provider_ref = ?', [a.providerRef])) throw new Refusal('That provider reference is already used by another booking.');
  await q.run("UPDATE open_web_bookings SET status = 'held', provider_ref = ?, updated_at = now() WHERE id = ?", [a.providerRef, b.id]);
  await post(q, {
    kind: 'escrow_funded', clientId: a.clientId, reference: `escrow:fund:${b.id}`, memo: `Held for ${b.domain}`,
    entries: [
      { account: ACCOUNTS.escrowCash, direction: 'debit', amount: Number(b.amount_kobo), currency: 'NGN_KOBO' },
      { account: ACCOUNTS.escrowHeld, direction: 'credit', amount: Number(b.amount_kobo), currency: 'NGN_KOBO' },
    ],
  });
  await event(q, b.id, 'funded', `${naira(Number(b.amount_kobo))} held against provider reference ${a.providerRef}.`, a.actor);
  return getBooking(q, a.clientId, b.id);
}

export interface ReleaseEvidence {
  /** What your own ad server counted for this placement (tag_live). */
  ad_server_impressions?: number;
  /** The day your ad server first counted an impression (tag_live), YYYY-MM-DD. */
  first_impression_on?: string;
  /** A campaign_audit recorded for this booking (mid_flight_delivery, final_delivery). */
  audit_id?: number;
  /** What was checked, in words, for the record. */
  note: string;
}

/** Releases one stage of a held booking, only when the measured figures for that stage are on record. */
export async function releaseMilestone(q: Q, a: { clientId: string; bookingId: string; milestoneId: string; evidence: ReleaseEvidence; actor: string }) {
  const b = await mustGet(q, a.clientId, a.bookingId);
  if (b.status !== 'held' && b.status !== 'partially_released') throw new Refusal(`Booking ${b.id} is ${b.status}; there is nothing to release.`);
  const ms = await q.all<any>('SELECT * FROM open_web_milestones WHERE booking_id = ? ORDER BY position FOR UPDATE', [b.id]);
  const m = ms.find((x) => x.id === a.milestoneId);
  if (!m) throw new Refusal(`No stage "${a.milestoneId}" on booking ${b.id}. Stages: ${ms.map((x) => x.id).join(', ')}.`);
  if (m.status !== 'pending') throw new Refusal(`Stage ${m.id} is already ${m.status}.`);
  const earlier = ms.filter((x) => x.position < m.position && x.status !== 'released');
  if (earlier.length) throw new Refusal(`Release the stages in order: ${earlier.map((x) => x.id).join(', ')} first.`);
  if (!a.evidence?.note || a.evidence.note.trim().length < 10) throw new Refusal('Say what was checked, in at least a sentence, for the record.');

  // Measured evidence for this stage, from Craft's own records where it can be.
  const ev = a.evidence;
  // The latest report for the site, so checks recorded since the booking count once the report is re-run.
  const report = await latestReport(q, a.clientId, b.domain, REPORT_MAX_AGE_DAYS);
  const checklist = (report?.report.checklist ?? []) as ChecklistItem[];
  const pending = HUMAN_CHECKS_BEFORE_RELEASE.filter((id) => checklist.find((c) => c.id === id)?.status !== 'pass');
  const manual = await getManualChecks(q, a.clientId, b.domain);
  const facts: Record<string, unknown> = {};
  if (m.id === 'tag_live') {
    if (!ev.ad_server_impressions || ev.ad_server_impressions < 1) throw new Refusal('Give the impressions your own ad server counted for this placement.');
    if (!ev.first_impression_on || !/^\d{4}-\d{2}-\d{2}$/.test(ev.first_impression_on)) throw new Refusal('Give the day your ad server first counted an impression (YYYY-MM-DD).');
    if (ev.first_impression_on > addDays(b.flight_start, 2)) throw new Refusal(`The tag first served on ${ev.first_impression_on}, more than 48 hours after the flight start (${b.flight_start}). This stage's condition is not met.`);
    Object.assign(facts, { ad_server_impressions: ev.ad_server_impressions, first_impression_on: ev.first_impression_on });
  } else {
    if (!ev.audit_id) throw new Refusal('Run a weekly check for this booking first (Websites → Weekly check), then release against it.');
    const audit = await q.one<any>('SELECT id, input, result, verdict, created_at::date::text AS day FROM open_web_audits WHERE id = ? AND client_id = ? AND booking_id = ?', [ev.audit_id, a.clientId, b.id]);
    if (!audit) throw new Refusal(`Audit ${ev.audit_id} is not recorded for this booking.`);
    if (audit.day < b.flight_start) throw new Refusal('That audit is from before the flight started.');
    if (audit.verdict === 'stop_buying') throw new Refusal(`Audit ${audit.id} says stop_buying. Nothing is released on a failed check: refund the remaining stages instead.`);
    const committed = Number(b.committed_impressions ?? 0);
    if (!committed) throw new Refusal('This booking has no committed impression volume, so delivery cannot be measured against it.');
    const delivered = Number(audit.input.adServerImpressions ?? 0);
    if (m.id === 'mid_flight_delivery' && delivered < 0.4 * committed) {
      throw new Refusal(`Your ad server counted ${delivered.toLocaleString()} impressions, under 40% of the ${committed.toLocaleString()} committed.`);
    }
    if (m.id === 'final_delivery') {
      if (delivered < committed) throw new Refusal(`Your ad server counted ${delivered.toLocaleString()} of the ${committed.toLocaleString()} committed impressions.`);
      const ratio = audit.result.metrics?.publisherOverreportRatio;
      if (ratio === null || ratio === undefined) throw new Refusal('The audit needs the publisher’s own reported impressions, to reconcile against.');
      if (ratio >= 1.25) throw new Refusal(`The publisher reports ${Number(ratio).toFixed(2)}x your ad server's count, over the 1.25x tolerance.`);
      const sightings = manual?.livePlacementVerifiedAt?.length ?? 0;
      if (sightings < 2) throw new Refusal(`The live placement has been sighted ${sightings} time(s) from an unfamiliar network; two are needed. Record each day you saw it under Websites → “What you found out”.`);
      Object.assign(facts, { publisher_overreport_ratio: ratio, sightings });
    }
    Object.assign(facts, { audit_id: audit.id, audit_verdict: audit.verdict, ad_server_impressions: delivered, committed_impressions: committed });
  }
  if (pending.length) {
    const label = (id: string) => checklist.find((c) => c.id === id)?.label ?? id.replace(/_/g, ' ');
    throw new Refusal(`These checks have not passed for ${b.domain}: ${pending.map(label).join('; ')}. Record what was found under Websites → “What you found out”; the site is re-checked when saved.`);
  }

  await q.run("UPDATE open_web_milestones SET status = 'released', evidence = ?::jsonb, decided_by = ?, decided_at = now() WHERE booking_id = ? AND id = ?",
    [{ ...facts, note: ev.note.trim() }, a.actor, b.id, m.id]);
  const allReleased = ms.every((x) => x.id === m.id || x.status === 'released');
  await q.run('UPDATE open_web_bookings SET status = ?, updated_at = now() WHERE id = ?', [allReleased ? 'released' : 'partially_released', b.id]);
  await post(q, {
    kind: 'escrow_released', clientId: a.clientId, reference: `escrow:release:${b.id}:${m.id}`, memo: `${m.label} — ${b.domain}`,
    entries: [
      { account: ACCOUNTS.escrowHeld, direction: 'debit', amount: Number(m.amount_kobo), currency: 'NGN_KOBO' },
      { account: ACCOUNTS.publisherPayable, direction: 'credit', amount: Number(m.amount_kobo), currency: 'NGN_KOBO' },
    ],
  });
  await event(q, b.id, 'stage_released', `${m.label}: ${naira(Number(m.amount_kobo))} released. Measured: ${JSON.stringify(facts)}. ${ev.note.trim()}`, a.actor);
  return getBooking(q, a.clientId, b.id);
}

/** Forfeits every stage not yet released and returns that money to the owner (or cancels an unfunded booking). */
export async function refundBooking(q: Q, a: { clientId: string; bookingId: string; reason: string; actor: string }) {
  if (!a.reason || a.reason.trim().length < 10) throw new Refusal('Give the reason for the refund, in at least a sentence.');
  const b = await mustGet(q, a.clientId, a.bookingId);
  if (b.status === 'awaiting_funding' || b.status === 'blocked') {
    await q.run("UPDATE open_web_bookings SET status = 'cancelled', updated_at = now() WHERE id = ?", [b.id]);
    await event(q, b.id, 'cancelled', `Cancelled before any money was held. ${a.reason.trim()}`, a.actor);
    return getBooking(q, a.clientId, b.id);
  }
  if (b.status !== 'held' && b.status !== 'partially_released') throw new Refusal(`Booking ${b.id} is ${b.status}; there is nothing to refund.`);
  const pending = await q.all<any>("SELECT id, amount_kobo FROM open_web_milestones WHERE booking_id = ? AND status = 'pending'", [b.id]);
  const refund = pending.reduce((n, m) => n + Number(m.amount_kobo), 0);
  await q.run("UPDATE open_web_milestones SET status = 'forfeited', decided_by = ?, decided_at = now() WHERE booking_id = ? AND status = 'pending'", [a.actor, b.id]);
  await q.run("UPDATE open_web_bookings SET status = 'refunded', updated_at = now() WHERE id = ?", [b.id]);
  if (refund > 0) {
    await post(q, {
      kind: 'escrow_refunded', clientId: a.clientId, reference: `escrow:refund:${b.id}`, memo: `Refund — ${b.domain}`,
      entries: [
        { account: ACCOUNTS.escrowHeld, direction: 'debit', amount: refund, currency: 'NGN_KOBO' },
        { account: ACCOUNTS.refundsPayable, direction: 'credit', amount: refund, currency: 'NGN_KOBO' },
      ],
    });
  }
  await event(q, b.id, 'refunded', `${naira(refund)} (${pending.length} stage(s) not yet earned) returned to the owner. ${a.reason.trim()}`, a.actor);
  return getBooking(q, a.clientId, b.id);
}
