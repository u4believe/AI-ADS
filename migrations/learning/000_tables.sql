-- The learning store's own tables, created here when it is on a database of its own (LEARNING_DATABASE_URL on another
-- server). On the shared server they already exist (moved there by core's migration 027) and nothing here changes them.
CREATE TABLE IF NOT EXISTS library_ads (
  id                  TEXT PRIMARY KEY,
  source              TEXT NOT NULL CHECK (source IN ('manual', 'meta_api', 'tiktok_api', 'google_bq', 'meta_account')),
  platform            TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'meta', 'tiktok', 'youtube', 'google', 'other')),
  external_id         TEXT,
  url                 TEXT,
  market              TEXT NOT NULL,
  advertiser          TEXT,
  advertiser_location TEXT,
  business_type       TEXT,
  format              TEXT,
  ad_text             TEXT,
  headline            TEXT,
  call_to_action      TEXT,
  started_on          DATE,
  last_seen_running   DATE,
  stopped_on          DATE,
  reach               TEXT,
  media               JSONB NOT NULL DEFAULT '[]',
  screenshot          BYTEA,
  screenshot_type     TEXT,
  notes               TEXT,
  topic               TEXT,
  raw                 JSONB NOT NULL DEFAULT '{}',
  analysis            JSONB,
  analysis_version    TEXT,
  added_by            TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  outcome             TEXT CHECK (outcome IN ('winner', 'loser', 'unproven')),
  performance         JSONB,
  UNIQUE (source, platform, external_id)
);
CREATE INDEX IF NOT EXISTS library_ads_market ON library_ads (market, business_type);
CREATE TABLE IF NOT EXISTS library_stats (
  source TEXT NOT NULL, name TEXT NOT NULL, data JSONB NOT NULL, fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, name)
);
CREATE TABLE IF NOT EXISTS patterns (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  business_type  TEXT NOT NULL,
  stage          TEXT NOT NULL,
  language_style TEXT NOT NULL,
  hook_type      TEXT,
  offer_type     TEXT,
  proof_type     TEXT,
  strength       REAL NOT NULL,
  summary        TEXT NOT NULL,
  template       TEXT NOT NULL,
  why_it_works   TEXT NOT NULL,
  last_seen      DATE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_ad_id   TEXT REFERENCES library_ads(id) ON DELETE SET NULL,
  winners        INT NOT NULL DEFAULT 0,
  losers         INT NOT NULL DEFAULT 0,
  unproven       INT NOT NULL DEFAULT 0,
  why_it_fails   TEXT
);
CREATE TABLE IF NOT EXISTS pattern_evidence (
  pattern_id TEXT NOT NULL REFERENCES patterns(id) ON DELETE CASCADE,
  ad_id      TEXT NOT NULL REFERENCES library_ads(id) ON DELETE CASCADE,
  outcome    TEXT NOT NULL CHECK (outcome IN ('winner', 'loser', 'unproven')),
  PRIMARY KEY (pattern_id, ad_id)
);
CREATE INDEX IF NOT EXISTS pattern_evidence_ad ON pattern_evidence (ad_id);
CREATE TABLE IF NOT EXISTS swipe_ads (
  id TEXT PRIMARY KEY, advertiser TEXT, text TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ad_imports (
  id              BIGSERIAL PRIMARY KEY,
  account         TEXT NOT NULL,
  source          TEXT NOT NULL,
  file_name       TEXT,
  level           TEXT NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  currency        TEXT NOT NULL,
  rows_read       INT NOT NULL,
  rows_saved      INT NOT NULL,
  period_start    DATE,
  period_end      DATE,
  file_sha256     TEXT NOT NULL,
  missing_columns JSONB NOT NULL DEFAULT '[]',
  imported_by     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ad_results (
  id                   BIGSERIAL PRIMARY KEY,
  account              TEXT NOT NULL,
  level                TEXT NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  campaign_name        TEXT NOT NULL,
  adset_name           TEXT NOT NULL DEFAULT '',
  ad_name              TEXT NOT NULL DEFAULT '',
  period_start         DATE NOT NULL,
  period_end           DATE NOT NULL,
  objective            TEXT,
  currency             TEXT NOT NULL,
  spend_minor          BIGINT NOT NULL DEFAULT 0,
  impressions          BIGINT NOT NULL DEFAULT 0,
  reach                BIGINT NOT NULL DEFAULT 0,
  link_clicks          BIGINT NOT NULL DEFAULT 0,
  results              NUMERIC NOT NULL DEFAULT 0,
  result_indicator     TEXT,
  purchases            NUMERIC,
  purchase_value_minor BIGINT,
  leads                NUMERIC,
  messages             NUMERIC,
  landing_page_views   NUMERIC,
  adds_to_cart         NUMERIC,
  video_3s             NUMERIC,
  thruplays            NUMERIC,
  video_p25            NUMERIC,
  video_p50            NUMERIC,
  video_p75            NUMERIC,
  video_p95            NUMERIC,
  video_p100           NUMERIC,
  raw                  JSONB NOT NULL,
  import_id            BIGINT NOT NULL REFERENCES ad_imports(id),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account, level, campaign_name, adset_name, ad_name, period_start, period_end)
);
CREATE INDEX IF NOT EXISTS ad_results_campaign ON ad_results (account, campaign_name);
CREATE TABLE IF NOT EXISTS ad_campaign_map (
  account           TEXT NOT NULL,
  campaign_key      TEXT NOT NULL,
  campaign_label    TEXT NOT NULL,
  client_code       TEXT,
  business_type     TEXT,
  product_price_ngn INT,
  product_cost_ngn  INT,
  source            TEXT NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account, campaign_key)
);
CREATE TABLE IF NOT EXISTS ad_conversion_names (
  account    TEXT NOT NULL,
  indicator  TEXT NOT NULL,
  label      TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('purchase', 'lead', 'message', 'checkout', 'booking', 'other')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account, indicator)
);
CREATE TABLE IF NOT EXISTS meta_ad_accounts (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  account_label  TEXT NOT NULL,
  currency       TEXT,
  enabled        BOOLEAN NOT NULL DEFAULT true,
  last_synced_at TIMESTAMPTZ,
  synced_until   DATE,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
