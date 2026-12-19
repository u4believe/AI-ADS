-- The creative studio: owners' reference images (logo, products, screenshots), the pictures and videos made for their
-- ads (with the art direction, the review, and the owner's decision), and what Craft has learned they like.
ALTER TABLE jobs ADD COLUMN payload JSONB;

CREATE TABLE brand_assets (
  id          BIGSERIAL PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('logo', 'product', 'screenshot', 'other')),
  name        TEXT,
  mime        TEXT NOT NULL,
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX brand_assets_client ON brand_assets (client_id, created_at DESC);

CREATE TABLE creatives (
  id                 BIGSERIAL PRIMARY KEY,
  client_id          TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  campaign_id        TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  hook_id            TEXT NOT NULL,
  platform           TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  variant            INT NOT NULL DEFAULT 1,
  source_creative_id BIGINT REFERENCES creatives(id) ON DELETE SET NULL,  -- a video animates this picture
  status             TEXT NOT NULL CHECK (status IN ('queued', 'working', 'rendering', 'ready', 'failed')),
  direction          JSONB,           -- Astra's art direction
  review             JSONB,           -- Astra's check of the result
  attempts           INT NOT NULL DEFAULT 0,
  mime               TEXT,
  data               BYTEA,
  model              TEXT,            -- the model that made it
  video_job          TEXT,            -- the video model's job, while rendering
  decision           TEXT CHECK (decision IN ('accepted', 'rejected')),
  decision_reason    TEXT,
  used               BOOLEAN NOT NULL DEFAULT false,  -- went into a published ad
  error              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX creatives_campaign ON creatives (campaign_id, hook_id, platform, created_at);

CREATE TABLE creative_profiles (
  client_id   TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  notes       TEXT NOT NULL,
  decisions   INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
