-- Website ads made easy: banner sets (one photo cut into every banner size, with Craft's own headline, button and
-- logo), Google Display campaigns targeting chosen sites, and each site's weekly results.
CREATE TABLE banner_sets (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  brief_id     BIGINT REFERENCES open_web_work(id) ON DELETE SET NULL,
  source_creative_id BIGINT REFERENCES creatives(id) ON DELETE SET NULL,  -- a studio picture the owner kept
  status       TEXT NOT NULL CHECK (status IN ('queued', 'working', 'ready', 'failed')),
  headline     TEXT NOT NULL,
  cta          TEXT NOT NULL,
  base_mime    TEXT,
  base_data    BYTEA,
  review       JSONB,
  decision     TEXT CHECK (decision IN ('accepted', 'rejected')),
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX banner_sets_client ON banner_sets (client_id, created_at DESC);

CREATE TABLE banners (
  set_id  BIGINT NOT NULL REFERENCES banner_sets(id) ON DELETE CASCADE,
  size    TEXT NOT NULL,          -- 300x250 … or google_landscape / google_square (no text: Google adds its own)
  mime    TEXT NOT NULL,
  data    BYTEA NOT NULL,
  PRIMARY KEY (set_id, size)
);

CREATE TABLE web_campaigns (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  status       TEXT NOT NULL CHECK (status IN ('queued', 'working', 'done', 'failed')),
  settings     JSONB NOT NULL,     -- sites, banner set, budget, start, destination and each site's tracking code
  created      JSONB NOT NULL DEFAULT '{}',
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE site_weeks (
  client_id     TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  web_campaign_id BIGINT NOT NULL REFERENCES web_campaigns(id) ON DELETE CASCADE,
  domain        TEXT NOT NULL,
  week_start    DATE NOT NULL,
  impressions   BIGINT,
  clicks        BIGINT,
  cost_micro    BIGINT,
  conversions   NUMERIC,
  invalid_rate  NUMERIC,
  results       INT,              -- what the owner counted: chats or sales from this site's own link
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (web_campaign_id, domain, week_start)
);
