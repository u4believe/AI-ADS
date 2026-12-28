-- Stage 2: the creative studio and banners become the media service, with their own schema ({{media}}). Their tables
-- move there as they are; core no longer refers to them (a deleted business reaches media as an event), and media
-- keeps a copy of what it needs from a campaign (the ad, the business) with each request instead of reading core.
CREATE SCHEMA IF NOT EXISTS {{media}};

ALTER TABLE brand_assets DROP CONSTRAINT IF EXISTS brand_assets_client_id_fkey;
ALTER TABLE creatives DROP CONSTRAINT IF EXISTS creatives_client_id_fkey;
ALTER TABLE creatives DROP CONSTRAINT IF EXISTS creatives_campaign_id_fkey;
ALTER TABLE creative_profiles DROP CONSTRAINT IF EXISTS creative_profiles_client_id_fkey;
ALTER TABLE banner_sets DROP CONSTRAINT IF EXISTS banner_sets_client_id_fkey;
ALTER TABLE banner_sets DROP CONSTRAINT IF EXISTS banner_sets_brief_id_fkey;

ALTER TABLE brand_assets SET SCHEMA {{media}};
ALTER TABLE creatives SET SCHEMA {{media}};
ALTER TABLE creative_profiles SET SCHEMA {{media}};
ALTER TABLE banner_sets SET SCHEMA {{media}};
ALTER TABLE banners SET SCHEMA {{media}};

-- What media needs from core, sent with each request.
ALTER TABLE {{media}}.creatives ADD COLUMN context JSONB;
ALTER TABLE {{media}}.banner_sets ADD COLUMN context JSONB;
-- Files can live in object storage (Supabase Storage) instead of the database: then data is empty and blob_key names it.
ALTER TABLE {{media}}.brand_assets ALTER COLUMN data DROP NOT NULL;
ALTER TABLE {{media}}.brand_assets ADD COLUMN blob_key TEXT;
ALTER TABLE {{media}}.creatives ADD COLUMN blob_key TEXT;
ALTER TABLE {{media}}.banner_sets ADD COLUMN base_blob_key TEXT;
ALTER TABLE {{media}}.banners ALTER COLUMN data DROP NOT NULL;
ALTER TABLE {{media}}.banners ADD COLUMN blob_key TEXT;

-- Media's own job queue, and its own log of AI requests (each still charged to the owner's allowance through billing).
CREATE TABLE {{media}}.jobs (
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
CREATE INDEX media_jobs_ready ON {{media}}.jobs (run_after, id) WHERE status = 'queued';
CREATE TABLE {{media}}.ai_requests (LIKE ai_requests INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
CREATE SEQUENCE {{media}}.ai_requests_id_seq OWNED BY {{media}}.ai_requests.id;
ALTER TABLE {{media}}.ai_requests ALTER COLUMN id SET DEFAULT nextval('{{media}}.ai_requests_id_seq');
ALTER TABLE {{media}}.ai_requests ADD PRIMARY KEY (id);

-- Media work waiting in core's queue moves to media's.
INSERT INTO {{media}}.jobs (client_id, kind, payload, status, attempts)
  SELECT client_id, stage, COALESCE(payload, '{}'), 'queued', 0 FROM jobs WHERE stage IN ('creative', 'creative_learn', 'banners') AND status IN ('queued', 'running');
UPDATE jobs SET status = 'done', error = 'moved to the media service' WHERE stage IN ('creative', 'creative_learn', 'banners') AND status IN ('queued', 'running');

CREATE TABLE {{media}}.outbox (
  seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, source TEXT NOT NULL, data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ
);
CREATE INDEX ON {{media}}.outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE {{media}}.inbox (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, handled_at TIMESTAMPTZ NOT NULL DEFAULT now());
