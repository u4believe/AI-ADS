/**
 * Core's side of the ledger. The ledger itself belongs to the billing service (src/services/billing/ledger.ts); core
 * records each cost or money movement as a 'ledger.post' event in its outbox, in the same transaction as the thing it
 * records, and billing posts it exactly once. So no AI request is ever charged without its log row, or logged without
 * its charge reaching the ledger.
 */
import type { Q } from './db.ts';
import type { LedgerKind } from '../platform/events.ts';
import { ACCOUNTS, type Currency, type Entry } from '../services/billing/ledger.ts';

export { ACCOUNTS, type Currency, type Entry };

/** Queues one balanced transaction for the ledger. Returns false if this reference was already queued. */
export async function post(q: Q, tx: { kind: LedgerKind; clientId: string; reference: string; memo?: string; entries: Entry[] }): Promise<boolean> {
  const totals = new Map<string, number>();
  for (const e of tx.entries) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) throw new Error(`Ledger amounts must be positive whole numbers, got ${e.amount}`);
    totals.set(e.currency, (totals.get(e.currency) ?? 0) + (e.direction === 'debit' ? e.amount : -e.amount));
  }
  if (tx.entries.length < 2 || [...totals.values()].some((t) => t !== 0)) throw new Error(`Ledger transaction ${tx.reference} does not balance`);
  const data = { kind: tx.kind, client_id: tx.clientId, reference: tx.reference, memo: tx.memo, entries: tx.entries };
  const n = await q.run("INSERT INTO outbox (id, type, source, data) VALUES (?, 'ledger.post', 'core', ?::jsonb) ON CONFLICT (id) DO NOTHING",
    [`ledger:${tx.reference}`, JSON.stringify(data)]);
  return n > 0;
}
