-- Billing's own tables, created here when billing runs on a database of its own (BILLING_DATABASE_URL on another
-- server). On the shared server they already exist (moved there by core's migration 021) and nothing here changes them:
-- every statement only creates what is missing.
CREATE TABLE IF NOT EXISTS plans (
  code                 TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  price_kobo           BIGINT NOT NULL CHECK (price_kobo > 0),
  ai_cap_usd_micro     BIGINT NOT NULL CHECK (ai_cap_usd_micro >= 0),
  campaigns_per_period INT NOT NULL,
  paystack_plan_code   TEXT,
  active               BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS subscriptions (
  client_id              TEXT PRIMARY KEY,
  plan_code              TEXT NOT NULL REFERENCES plans(code),
  status                 TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled')),
  period_start           TIMESTAMPTZ NOT NULL,
  period_end             TIMESTAMPTZ NOT NULL,
  paystack_customer_code TEXT,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payments (
  reference    TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL,
  plan_code    TEXT NOT NULL REFERENCES plans(code),
  amount_kobo  BIGINT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
  paid_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS paystack_subscriptions (
  subscription_code  TEXT PRIMARY KEY,
  customer_code      TEXT NOT NULL,
  email_token        TEXT,
  paystack_plan_code TEXT,
  status             TEXT NOT NULL,
  next_payment_date  TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS paystack_subscriptions_customer ON paystack_subscriptions (customer_code);
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  client_id   TEXT NOT NULL,
  reference   TEXT NOT NULL UNIQUE,
  memo        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id              BIGSERIAL PRIMARY KEY,
  transaction_id  BIGINT NOT NULL REFERENCES ledger_transactions(id),
  account         TEXT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount          BIGINT NOT NULL CHECK (amount > 0),
  currency        TEXT NOT NULL CHECK (currency IN ('NGN_KOBO', 'USD_MICRO'))
);
CREATE INDEX IF NOT EXISTS ledger_entries_tx ON ledger_entries (transaction_id);
CREATE INDEX IF NOT EXISTS ledger_tx_client ON ledger_transactions (client_id, kind, created_at);

-- The ledger's guards: append-only, and every transaction balanced when it commits.
CREATE OR REPLACE FUNCTION {{billing}}.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE OR REPLACE FUNCTION {{billing}}.ledger_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM {{billing}}.ledger_entries WHERE transaction_id = NEW.transaction_id
    GROUP BY currency
    HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
  ) THEN RAISE EXCEPTION 'ledger transaction % does not balance', NEW.transaction_id; END IF;
  RETURN NULL;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_transactions_append_only' AND tgrelid = '{{billing}}.ledger_transactions'::regclass) THEN
    CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON {{billing}}.ledger_transactions FOR EACH ROW EXECUTE FUNCTION {{billing}}.forbid_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_entries_append_only' AND tgrelid = '{{billing}}.ledger_entries'::regclass) THEN
    CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON {{billing}}.ledger_entries FOR EACH ROW EXECUTE FUNCTION {{billing}}.forbid_change();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ledger_balanced' AND tgrelid = '{{billing}}.ledger_entries'::regclass) THEN
    CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON {{billing}}.ledger_entries
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION {{billing}}.ledger_must_balance();
  END IF;
END $$;

-- The plans, and Craft's own internal account for its own AI work (the library), as core's migrations 001 and 004 made them.
INSERT INTO plans (code, name, price_kobo, ai_cap_usd_micro, campaigns_per_period) VALUES
  ('starter', 'Starter', 1500000, 5000000, 3),
  ('growth', 'Growth', 3500000, 15000000, 10)
ON CONFLICT (code) DO NOTHING;
INSERT INTO plans (code, name, price_kobo, ai_cap_usd_micro, campaigns_per_period, active)
  VALUES ('internal', 'Internal (not for sale)', 1, 50000000, 0, false) ON CONFLICT (code) DO NOTHING;
INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end)
  VALUES ('craft_internal', 'internal', 'active', date_trunc('month', now()), date_trunc('month', now()) + interval '100 years')
ON CONFLICT (client_id) DO NOTHING;
