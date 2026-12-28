/**
 * The events services send each other. Each is written to the sender's outbox in the same database transaction as the
 * change it reports (src/platform/outbox.ts), so an event is never lost and never sent for a change that did not happen.
 * Receivers handle each event once (src/platform/inbox.ts). Add fields freely; never rename or remove one.
 */
import type { Entry } from '../services/billing/ledger.ts';

export type LedgerKind = 'subscription_payment' | 'ai_cost' | 'escrow_funded' | 'escrow_released' | 'escrow_refunded';

export interface Events {
  /** A cost or money movement for billing to post to the ledger, exactly once per reference. */
  'ledger.post': { kind: LedgerKind; client_id: string; reference: string; memo?: string; entries: Entry[] };
  /** A business was deleted ("Delete my data"): other services remove what they hold for it (the ledger stays). */
  'business.deleted': { client_id: string };
  /** A plan started or renewed. */
  'plan.activated': { client_id: string; plan_code: string; period_end: string };
  /** A plan that does not renew ends in a few days, or has ended: core emails the owner. */
  'plan.ending_soon': { client_id: string; plan_name: string; period_end: string; dedupe_key: string };
  'plan.ended': { client_id: string; plan_name: string; period_end: string; dedupe_key: string };
  /** The owner chose (or re-chose) the ad account a connection reads; for Meta, core fills its ad-account page from it. */
  'connection.account_chosen': { client_id: string; platform: string; account: { id: string; name: string; currency: string | null; active?: boolean; has_payment?: boolean } };
  /** A connection was removed (disconnected, or the business was deleted). */
  'connection.removed': { client_id: string; platform: string };
  /** Media work finished or failed (the creative studio, banners). */
  'media.ready': { client_id: string; kind: 'creative' | 'banners'; id: number; campaign_id?: string | null };
  'media.failed': { client_id: string; kind: 'creative' | 'banners'; id: number; campaign_id?: string | null; message: string };
}

export type EventType = keyof Events;
export interface Envelope<T extends EventType = EventType> {
  /** Unique per event: receivers use it to handle each event once. */
  id: string;
  type: T;
  /** The service that sent it. */
  source: string;
  at: string;
  data: Events[T];
}
