-- Ad accounts connected through Meta's Marketing API (read-only). Craft pulls each account's ads (text, headline,
-- button, image or video thumbnail) and daily results per ad, and learns from them with their real results.

CREATE TABLE meta_ad_accounts (
  id              TEXT PRIMARY KEY,            -- act_1234567890
  name            TEXT NOT NULL,
  account_label   TEXT NOT NULL,               -- the name results are filed under, e.g. "MY ACCONT", to match Drive imports
  currency        TEXT,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  last_synced_at  TIMESTAMPTZ,
  synced_until    DATE,                        -- results are complete up to this day
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ads from connected accounts join the ad library with their real results.
ALTER TABLE library_ads DROP CONSTRAINT library_ads_source_check;
ALTER TABLE library_ads ADD CONSTRAINT library_ads_source_check CHECK (source IN ('manual', 'meta_api', 'tiktok_api', 'google_bq', 'meta_account'));
ALTER TABLE library_ads ADD COLUMN performance JSONB;  -- real results: spend, results, cost per result, kind, profit when known
