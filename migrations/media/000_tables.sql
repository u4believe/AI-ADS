-- Media's own tables, created here when media runs on a database of its own (MEDIA_DATABASE_URL on another server).
-- On the shared server they already exist (moved there by core's migration 022) and nothing here changes them.
CREATE TABLE IF NOT EXISTS brand_assets (
  id          BIGSERIAL PRIMARY KEY,
  client_id   TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('logo', 'product', 'screenshot', 'other')),
  name        TEXT,
  mime        TEXT NOT NULL,
  data        BYTEA,
  blob_key    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brand_assets_client ON brand_assets (client_id, created_at DESC);
CREATE TABLE IF NOT EXISTS creatives (
  id                 BIGSERIAL PRIMARY KEY,
  client_id          TEXT NOT NULL,
  campaign_id        TEXT NOT NULL,
  hook_id            TEXT NOT NULL,
  platform           TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  variant            INT NOT NULL DEFAULT 1,
  source_creative_id BIGINT REFERENCES creatives(id) ON DELETE SET NULL,
  status             TEXT NOT NULL CHECK (status IN ('queued', 'working', 'rendering', 'ready', 'failed')),
  direction          JSONB,
  review             JSONB,
  attempts           INT NOT NULL DEFAULT 0,
  mime               TEXT,
  data               BYTEA,
  blob_key           TEXT,
  model              TEXT,
  video_job          TEXT,
  decision           TEXT CHECK (decision IN ('accepted', 'rejected')),
  decision_reason    TEXT,
  used               BOOLEAN NOT NULL DEFAULT false,
  error              TEXT,
  context            JSONB,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS creatives_campaign ON creatives (campaign_id, hook_id, platform, created_at);
CREATE TABLE IF NOT EXISTS creative_profiles (
  client_id   TEXT PRIMARY KEY,
  notes       TEXT NOT NULL,
  decisions   INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS banner_sets (
  id                 BIGSERIAL PRIMARY KEY,
  client_id          TEXT NOT NULL,
  brief_id           BIGINT,
  source_creative_id BIGINT REFERENCES creatives(id) ON DELETE SET NULL,
  status             TEXT NOT NULL CHECK (status IN ('queued', 'working', 'ready', 'failed')),
  headline           TEXT NOT NULL,
  cta                TEXT NOT NULL,
  base_mime          TEXT,
  base_data          BYTEA,
  base_blob_key      TEXT,
  review             JSONB,
  decision           TEXT CHECK (decision IN ('accepted', 'rejected')),
  error              TEXT,
  context            JSONB,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banner_sets_client ON banner_sets (client_id, created_at DESC);
CREATE TABLE IF NOT EXISTS banners (
  set_id    BIGINT NOT NULL REFERENCES banner_sets(id) ON DELETE CASCADE,
  size      TEXT NOT NULL,
  mime      TEXT NOT NULL,
  data      BYTEA,
  blob_key  TEXT,
  PRIMARY KEY (set_id, size)
);
CREATE TABLE IF NOT EXISTS jobs (
  id          BIGSERIAL PRIMARY KEY,
  client_id   TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('creative', 'creative_learn', 'banners')),
  payload     JSONB NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts    INT NOT NULL DEFAULT 0,
  run_after   TIMESTAMPTZ NOT NULL DEFAULT now(),
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_jobs_ready ON jobs (run_after, id) WHERE status = 'queued';
CREATE TABLE IF NOT EXISTS outbox (
  seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, source TEXT NOT NULL, data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS inbox (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, handled_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- Media's own AI request log, split by month from the start (like migrations/media/003 does to an existing one).
DO $$
DECLARE m date := date_trunc('month', now())::date; last date := date_trunc('month', now() + interval '3 months')::date;
BEGIN
  IF to_regclass('ai_requests') IS NOT NULL THEN RETURN; END IF;
  CREATE TABLE ai_requests (
    id              BIGSERIAL,
    client_id       TEXT NOT NULL,
    campaign_id     TEXT,
    task            TEXT NOT NULL,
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
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    escalated       BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (id, created_at)
  ) PARTITION BY RANGE (created_at);
  WHILE m <= last LOOP
    EXECUTE format('CREATE TABLE %I PARTITION OF ai_requests FOR VALUES FROM (%L) TO (%L)', 'ai_requests_p' || to_char(m, 'YYYYMM'), m, (m + interval '1 month')::date);
    m := (m + interval '1 month')::date;
  END LOOP;
  CREATE TABLE ai_requests_p_default PARTITION OF ai_requests DEFAULT;
  CREATE INDEX ai_requests_client ON ai_requests (client_id, created_at);
  CREATE INDEX ai_requests_model ON ai_requests (model, created_at);
END $$;
