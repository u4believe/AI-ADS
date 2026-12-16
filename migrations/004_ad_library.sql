-- The ad library: real ads from the Meta, TikTok and Google/YouTube ad libraries.
-- Nigerian ads are saved by hand (link, text, screenshot); reference ads come from the official sources
-- (Meta Ad Library API, TikTok Commercial Content API, Google's Ads Transparency dataset), which cover Europe.

CREATE TABLE library_ads (
  id                 TEXT PRIMARY KEY,
  source             TEXT NOT NULL CHECK (source IN ('manual', 'meta_api', 'tiktok_api', 'google_bq')),
  platform           TEXT NOT NULL CHECK (platform IN ('facebook', 'instagram', 'meta', 'tiktok', 'youtube', 'google', 'other')),
  external_id        TEXT,                    -- the ad's id in its library, when known
  url                TEXT,                    -- the ad's library page
  market             TEXT NOT NULL,           -- 'NG' for Nigerian ads; otherwise where the reference ad ran ('EU', 'GB', …)
  advertiser         TEXT,
  advertiser_location TEXT,                   -- country of the advertiser, when the source says (Google does)
  business_type      TEXT,
  format             TEXT,                    -- video, image, carousel, text
  ad_text            TEXT,                    -- the words of the ad, or what is said in the video
  headline           TEXT,
  call_to_action     TEXT,
  started_on         DATE,
  last_seen_running  DATE,                    -- the last day someone (or an import) saw it still running
  stopped_on         DATE,
  reach              TEXT,                    -- as the library states it: "10K-100K", "11K"
  media              JSONB NOT NULL DEFAULT '[]',  -- links to the video or image in the library
  screenshot         BYTEA,                   -- a screenshot saved by hand (small; videos stay in the library)
  screenshot_type    TEXT,
  notes              TEXT,
  topic              TEXT,                    -- Google's topic for the ad
  raw                JSONB NOT NULL DEFAULT '{}',
  analysis           JSONB,                   -- the AI breakdown: hook, offer, angle, structure, why it might work
  analysis_version   TEXT,
  added_by           TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, platform, external_id)
);
CREATE INDEX library_ads_market ON library_ads (market, business_type);

-- Figures about ads in general, from reference sources (e.g. formats and run lengths by topic, reasons ads are removed).
CREATE TABLE library_stats (
  source      TEXT NOT NULL,
  name        TEXT NOT NULL,
  data        JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, name)
);

-- Patterns remember the ad they were drawn from.
ALTER TABLE patterns ADD COLUMN source_ad_id TEXT REFERENCES library_ads(id) ON DELETE SET NULL;

-- Craft's own AI work that belongs to no client (breaking down library ads) runs as this internal business,
-- so it is logged, costed to the ledger and capped like everything else. Not for sale: the plan is inactive.
INSERT INTO plans (code, name, price_kobo, ai_cap_usd_micro, campaigns_per_period, active)
VALUES ('internal', 'Internal (not for sale)', 1, 50000000, 0, false) ON CONFLICT (code) DO NOTHING;
INSERT INTO businesses (id, name) VALUES ('craft_internal', 'Craft (internal)') ON CONFLICT (id) DO NOTHING;
INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end)
VALUES ('craft_internal', 'internal', 'active', date_trunc('month', now()), date_trunc('month', now()) + interval '100 years')
ON CONFLICT (client_id) DO NOTHING;
