-- Stage 2: owners' ad-account connections become the connections service, with their own schema ({{connections}}).
-- The ad-account tokens (encrypted with AIADS_TOKEN_KEY) now sit apart from everything else; core asks the service
-- for a fresh token when it publishes, and a deleted business reaches it as an event.
CREATE SCHEMA IF NOT EXISTS {{connections}};
ALTER TABLE ad_connections DROP CONSTRAINT IF EXISTS ad_connections_client_id_fkey;
ALTER TABLE oauth_states DROP CONSTRAINT IF EXISTS oauth_states_client_id_fkey;
ALTER TABLE connected_ad_results DROP CONSTRAINT IF EXISTS connected_ad_results_client_id_fkey;
ALTER TABLE ad_connections SET SCHEMA {{connections}};
ALTER TABLE oauth_states SET SCHEMA {{connections}};
ALTER TABLE connected_ad_results SET SCHEMA {{connections}};

CREATE TABLE {{connections}}.outbox (
  seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, source TEXT NOT NULL, data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ
);
CREATE INDEX ON {{connections}}.outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE {{connections}}.inbox (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, handled_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE {{connections}}.http_stats (
  minute TIMESTAMPTZ NOT NULL, service TEXT NOT NULL, instance TEXT NOT NULL, route TEXT NOT NULL,
  total INT NOT NULL DEFAULT 0, errors INT NOT NULL DEFAULT 0, slow INT NOT NULL DEFAULT 0, total_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (minute, service, instance, route)
);
CREATE TABLE {{connections}}.heartbeats (
  service TEXT NOT NULL, instance TEXT NOT NULL, beat_at TIMESTAMPTZ NOT NULL, info JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (service, instance)
);
-- Every time a token is handed to another service (to publish, or to read ads for suggestions), for audit.
CREATE TABLE {{connections}}.token_handouts (
  id BIGSERIAL PRIMARY KEY, client_id TEXT NOT NULL, platform TEXT NOT NULL, caller TEXT NOT NULL, purpose TEXT NOT NULL,
  request_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
