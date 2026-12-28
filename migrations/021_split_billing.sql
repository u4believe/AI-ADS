-- Stage 2: billing and the ledger become their own service with their own schema ({{billing}}). Their tables move
-- there as they are (no copying), and core no longer refers to them: the links to businesses are dropped, and a
-- deleted business reaches billing as an event instead.
CREATE SCHEMA IF NOT EXISTS {{billing}};

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_client_id_fkey;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_client_id_fkey;

ALTER TABLE plans SET SCHEMA {{billing}};
ALTER TABLE subscriptions SET SCHEMA {{billing}};
ALTER TABLE payments SET SCHEMA {{billing}};
ALTER TABLE paystack_subscriptions SET SCHEMA {{billing}};
ALTER TABLE ledger_transactions SET SCHEMA {{billing}};
ALTER TABLE ledger_entries SET SCHEMA {{billing}};

-- The ledger's guards go with it, as billing's own functions (core keeps forbid_change for its own append-only logs).
DROP TRIGGER ledger_transactions_append_only ON {{billing}}.ledger_transactions;
DROP TRIGGER ledger_entries_append_only ON {{billing}}.ledger_entries;
CREATE FUNCTION {{billing}}.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON {{billing}}.ledger_transactions FOR EACH ROW EXECUTE FUNCTION {{billing}}.forbid_change();
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON {{billing}}.ledger_entries FOR EACH ROW EXECUTE FUNCTION {{billing}}.forbid_change();

DROP TRIGGER ledger_balanced ON {{billing}}.ledger_entries;
DROP FUNCTION ledger_must_balance();
CREATE FUNCTION {{billing}}.ledger_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM {{billing}}.ledger_entries WHERE transaction_id = NEW.transaction_id
    GROUP BY currency
    HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
  ) THEN RAISE EXCEPTION 'ledger transaction % does not balance', NEW.transaction_id; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON {{billing}}.ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION {{billing}}.ledger_must_balance();

-- Core's own outbox and inbox (src/platform/outbox.ts, inbox.ts).
CREATE TABLE IF NOT EXISTS outbox (
  seq         BIGSERIAL PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  type        TEXT NOT NULL,
  source      TEXT NOT NULL,
  data        JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS inbox (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  handled_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
