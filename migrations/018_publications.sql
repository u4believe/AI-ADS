-- Ads Craft created in an owner's own ad account (always paused, for the owner to check and switch on there).
CREATE TABLE publications (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  campaign_id  TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform     TEXT NOT NULL CHECK (platform IN ('meta', 'tiktok', 'google_ads')),
  status       TEXT NOT NULL CHECK (status IN ('queued', 'working', 'done', 'failed')),
  settings     JSONB NOT NULL,        -- what the owner chose: budget, start, ages, destination, which media per ad
  created      JSONB NOT NULL DEFAULT '{}',  -- the platform's ids for everything made, so a retry does not make it twice
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX publications_campaign ON publications (campaign_id, created_at DESC);
