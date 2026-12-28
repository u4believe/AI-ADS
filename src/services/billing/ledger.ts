/**
 * Double-entry ledger. Every money event is one transaction whose debits equal its credits.
 * The database enforces both that and append-only (migrations/001_init.sql); this module is the only writer.
 */
import type { Q } from '../../core/db.ts';

export type Currency = 'NGN_KOBO' | 'USD_MICRO';
export const ACCOUNTS = {
  cashPaystack: 'cash:paystack',
  subscriptionRevenue: 'revenue:subscriptions',
  aiExpense: 'expense:ai',
  aiPayable: 'payable:ai_providers',
  // Direct publisher bookings: money Craft holds for an owner until delivery is measured.
  escrowCash: 'cash:escrow',
  escrowHeld: 'liability:escrow_held',
  publisherPayable: 'payable:publishers',
  refundsPayable: 'payable:refunds',
} as const;

export interface Entry {
  account: string;
  direction: 'debit' | 'credit';
  amount: number;
  currency: Currency;
}

/**
 * Posts one balanced transaction. `reference` identifies the real-world event:
 * posting the same reference again does nothing and returns false.
 * Call it inside the same database transaction as the thing it records.
 */
export async function post(q: Q, tx: { kind: 'subscription_payment' | 'ai_cost' | 'escrow_funded' | 'escrow_released' | 'escrow_refunded'; clientId: string; reference: string; memo?: string; entries: Entry[] }): Promise<boolean> {
  const totals = new Map<string, number>();
  for (const e of tx.entries) {
    if (!Number.isSafeInteger(e.amount) || e.amount <= 0) throw new Error(`Ledger amounts must be positive whole numbers, got ${e.amount}`);
    totals.set(e.currency, (totals.get(e.currency) ?? 0) + (e.direction === 'debit' ? e.amount : -e.amount));
  }
  if (tx.entries.length < 2 || [...totals.values()].some((t) => t !== 0)) throw new Error(`Ledger transaction ${tx.reference} does not balance`);

  const row = await q.one<{ id: number }>(
    'INSERT INTO ledger_transactions (kind, client_id, reference, memo) VALUES (?,?,?,?) ON CONFLICT (reference) DO NOTHING RETURNING id',
    [tx.kind, tx.clientId, tx.reference, tx.memo ?? null],
  );
  if (!row) return false;
  for (const e of tx.entries) {
    await q.run('INSERT INTO ledger_entries (transaction_id, account, direction, amount, currency) VALUES (?,?,?,?,?)', [row.id, e.account, e.direction, e.amount, e.currency]);
  }
  return true;
}

/** Debits minus credits per account and currency. Summed over all accounts, each currency must be zero. */
export async function trialBalance(q: Q): Promise<{ account: string; currency: Currency; balance: number }[]> {
  return q.all(
    "SELECT account, currency, SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END)::bigint AS balance FROM ledger_entries GROUP BY account, currency ORDER BY account, currency",
  );
}
