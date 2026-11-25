-- AI Ads Platform — MVP schema (specification section 5).
-- "client_id" everywhere is the business ID.

CREATE EXTENSION IF NOT EXISTS vector SCHEMA public;

-- Accounts -------------------------------------------------------------------
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT UNIQUE,
  phone       TEXT UNIQUE,
  is_admin    BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE TABLE login_codes (
  id          BIGSERIAL PRIMARY KEY,
  identifier  TEXT NOT NULL,            -- the email or phone the code was sent to
  code_hash   TEXT NOT NULL,
  attempts    INT NOT NULL DEFAULT 0,
  used        BOOLEAN NOT NULL DEFAULT false,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX login_codes_identifier ON login_codes (identifier, created_at);
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One business per user in the MVP.
CREATE TABLE businesses (
  id          TEXT PRIMARY KEY,
  user_id     TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE interview_answers (
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL,
  recording   TEXT,                     -- storage key of the voice answer, if any
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, question)
);

-- Plans and payments ---------------------------------------------------------
CREATE TABLE plans (
  code                 TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  price_kobo           BIGINT NOT NULL CHECK (price_kobo > 0),
  -- The most AI cost this plan allows per billing period, in millionths of a US dollar.
  ai_cap_usd_micro     BIGINT NOT NULL CHECK (ai_cap_usd_micro >= 0),
  campaigns_per_period INT NOT NULL,
  paystack_plan_code   TEXT,
  active               BOOLEAN NOT NULL DEFAULT true
);
CREATE TABLE subscriptions (
  client_id              TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  plan_code              TEXT NOT NULL REFERENCES plans(code),
  status                 TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'cancelled')),
  period_start           TIMESTAMPTZ NOT NULL,
  period_end             TIMESTAMPTZ NOT NULL,
  paystack_customer_code TEXT,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE payments (
  reference    TEXT PRIMARY KEY,        -- Paystack reference. The primary key is what stops a replayed webhook crediting twice.
  client_id    TEXT NOT NULL REFERENCES businesses(id),
  plan_code    TEXT NOT NULL REFERENCES plans(code),
  amount_kobo  BIGINT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')),
  paid_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ledger: double entry, append-only ------------------------------------------
CREATE TABLE ledger_transactions (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,            -- subscription_payment | ai_cost
  client_id   TEXT NOT NULL,            -- not a foreign key: the ledger outlives a deleted business
  reference   TEXT NOT NULL UNIQUE,     -- the same event can never be posted twice
  memo        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE ledger_entries (
  id              BIGSERIAL PRIMARY KEY,
  transaction_id  BIGINT NOT NULL REFERENCES ledger_transactions(id),
  account         TEXT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount          BIGINT NOT NULL CHECK (amount > 0),
  currency        TEXT NOT NULL CHECK (currency IN ('NGN_KOBO', 'USD_MICRO'))
);
CREATE INDEX ledger_entries_tx ON ledger_entries (transaction_id);
CREATE INDEX ledger_tx_client ON ledger_transactions (client_id, kind, created_at);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Debits must equal credits for every transaction, checked by the database when the transaction commits.
CREATE FUNCTION ledger_must_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM ledger_entries WHERE transaction_id = NEW.transaction_id
    GROUP BY currency
    HAVING SUM(CASE direction WHEN 'debit' THEN amount ELSE -amount END) <> 0
  ) THEN RAISE EXCEPTION 'ledger transaction % does not balance', NEW.transaction_id; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_must_balance();

-- Generation log: every AI request -------------------------------------------
CREATE TABLE ai_requests (
  id              BIGSERIAL PRIMARY KEY,
  client_id       TEXT NOT NULL,
  campaign_id     TEXT,
  task            TEXT NOT NULL,        -- the pipeline stage or check
  prompt_version  TEXT NOT NULL,
  provider        TEXT,
  model           TEXT,
  input           JSONB NOT NULL,
  output          JSONB,
  input_tokens    INT NOT NULL DEFAULT 0,
  output_tokens   INT NOT NULL DEFAULT 0,
  cost_usd_micro  BIGINT NOT NULL DEFAULT 0,
  status          TEXT NOT NULL CHECK (status IN ('ok', 'refused_cap', 'refused_scope', 'failed')),
  error           TEXT,
  latency_ms      INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_requests_client ON ai_requests (client_id, created_at);

-- Campaigns -------------------------------------------------------------------
CREATE TABLE campaigns (
  id               TEXT PRIMARY KEY,
  client_id        TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  goal             TEXT,
  copy_and_briefs  JSONB,
  tracking_plan    JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE offers (
  seq          BIGSERIAL,
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id    TEXT NOT NULL,
  body         JSONB NOT NULL,
  approved     BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE angles (
  seq          BIGSERIAL,
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id    TEXT NOT NULL,
  body         JSONB NOT NULL,
  approved     BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE patterns (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  business_type   TEXT NOT NULL,
  stage           TEXT NOT NULL,
  language_style  TEXT NOT NULL,
  hook_type       TEXT,
  offer_type      TEXT,
  proof_type      TEXT,
  strength        REAL NOT NULL,
  summary         TEXT NOT NULL,
  template        TEXT NOT NULL,
  why_it_works    TEXT NOT NULL,
  last_seen       DATE,
  embedding       vector(1024),         -- filled in build step 12
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE hooks (
  seq             BIGSERIAL,
  id              TEXT PRIMARY KEY,
  campaign_id     TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id       TEXT NOT NULL,
  angle_id        TEXT NOT NULL REFERENCES angles(id) ON DELETE CASCADE,
  pattern_id      TEXT REFERENCES patterns(id),
  text            TEXT NOT NULL,
  language_style  TEXT NOT NULL,
  hook_type       TEXT NOT NULL,
  platform        TEXT NOT NULL,
  critic_score    REAL,
  critic_reason   TEXT,
  critic_detail   JSONB,
  selected        BOOLEAN NOT NULL DEFAULT false,
  discarded       BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX hooks_client ON hooks (client_id);
-- The hand-built swipe file: outside ads. Compared against, never returned by any tool.
CREATE TABLE swipe_ads (
  id          TEXT PRIMARY KEY,
  advertiser  TEXT,
  text        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Empty in the MVP. Later holds results per hook once accounts are connected.
CREATE TABLE outcomes (
  id           BIGSERIAL PRIMARY KEY,
  hook_id      TEXT NOT NULL REFERENCES hooks(id) ON DELETE CASCADE,
  platform     TEXT NOT NULL,
  metrics      JSONB NOT NULL,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ad account: no passwords or card details, ever ------------------------------
CREATE TABLE ad_account_setup (
  client_id               TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  platform                TEXT NOT NULL DEFAULT 'meta',
  setup_path              TEXT CHECK (setup_path IN ('new_account', 'existing_account')),
  ad_account_id           TEXT,
  currency                TEXT,
  payment_method_ticked   BOOLEAN NOT NULL DEFAULT false,
  wizard_steps_done       JSONB NOT NULL DEFAULT '[]',
  connect_status          TEXT NOT NULL DEFAULT 'not_connected',
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Background jobs: a queue that lives in Postgres -----------------------------
CREATE TABLE jobs (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  stage        TEXT NOT NULL,           -- offers | angles | hooks | copy
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts     INT NOT NULL DEFAULT 0,
  owner_message TEXT,                   -- what the owner is told if it failed
  error        TEXT,                    -- the technical reason, for the back office
  requested_by TEXT NOT NULL DEFAULT 'owner',  -- owner | admin
  run_after    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready ON jobs (status, run_after);
CREATE INDEX jobs_campaign ON jobs (campaign_id, id);

-- The gate --------------------------------------------------------------------
CREATE TABLE idempotency (
  client_id   TEXT NOT NULL,
  tool        TEXT NOT NULL,
  request_id  TEXT NOT NULL,
  input_hash  TEXT NOT NULL,
  result      JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, tool, request_id)
);
CREATE TABLE call_log (
  id           BIGSERIAL PRIMARY KEY,
  at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  caller_role  TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  tool         TEXT NOT NULL,
  input        JSONB NOT NULL,
  outcome      TEXT NOT NULL,           -- ok | replayed | refused | error
  detail       TEXT
);
CREATE INDEX call_log_rate ON call_log (client_id, at);
CREATE TRIGGER call_log_append_only BEFORE UPDATE OR DELETE ON call_log FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Placeholder plans. The real price waits on AI cost per package measured in the pilot (open question 1).
INSERT INTO plans (code, name, price_kobo, ai_cap_usd_micro, campaigns_per_period) VALUES
  ('starter', 'Starter', 1500000, 5000000, 3),
  ('growth',  'Growth',  3500000, 15000000, 10);
