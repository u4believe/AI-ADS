-- Real ad results imported from Meta Ads Manager exports (the learning loop).
-- Results are kept per account, campaign, ad set and ad, per reporting period. Re-importing the same period
-- replaces its numbers (Meta's figures settle over a few days), so importing a newer export is always safe.

CREATE TABLE ad_imports (
  id            BIGSERIAL PRIMARY KEY,
  account       TEXT NOT NULL,            -- whose ad account: "CLIENT ACCOUNT", "MY ACCOUNT", or a Craft client later
  source        TEXT NOT NULL,            -- 'upload', 'drive', 'cli'
  file_name     TEXT,
  level         TEXT NOT NULL CHECK (level IN ('campaign', 'adset', 'ad')),
  currency      TEXT NOT NULL,
  rows_read     INT NOT NULL,
  rows_saved    INT NOT NULL,
  period_start  DATE,
  period_end    DATE,
  file_sha256   TEXT NOT NULL,
  missing_columns JSONB NOT NULL DEFAULT '[]',  -- the useful columns this export did not include
  imported_by   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ad_results (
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
  spend_minor          BIGINT NOT NULL DEFAULT 0,  -- kobo for NGN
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
  raw                  JSONB NOT NULL,             -- the whole row, so columns we do not use yet are not lost
  import_id            BIGINT NOT NULL REFERENCES ad_imports(id),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account, level, campaign_name, adset_name, ad_name, period_start, period_end)
);
CREATE INDEX ad_results_campaign ON ad_results (account, campaign_name);

-- Which client and business type each campaign belongs to (from the ads creator's key sheet, or set in the back office).
-- campaign_key is the campaign name normalised, with "– Copy" suffixes removed, so a duplicated campaign inherits it.
CREATE TABLE ad_campaign_map (
  account            TEXT NOT NULL,
  campaign_key       TEXT NOT NULL,
  campaign_label     TEXT NOT NULL,
  client_code        TEXT,
  business_type      TEXT,
  product_price_ngn  INT,
  product_cost_ngn   INT,
  source             TEXT NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account, campaign_key)
);

-- What each custom conversion counts. Meta exports only an id ("offsite_conversion.custom.1833…"); until it is
-- named here, its results are not used in benchmarks.
CREATE TABLE ad_conversion_names (
  account     TEXT NOT NULL,
  indicator   TEXT NOT NULL,
  label       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('purchase', 'lead', 'message', 'checkout', 'booking', 'other')),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account, indicator)
);
