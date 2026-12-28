-- Observability (src/platform/observe.ts): request counts per minute, and heartbeats of the running processes.
CREATE TABLE IF NOT EXISTS http_stats (
  minute TIMESTAMPTZ NOT NULL, service TEXT NOT NULL, instance TEXT NOT NULL, route TEXT NOT NULL,
  total INT NOT NULL DEFAULT 0, errors INT NOT NULL DEFAULT 0, slow INT NOT NULL DEFAULT 0, total_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (minute, service, instance, route)
);
CREATE TABLE IF NOT EXISTS heartbeats (
  service TEXT NOT NULL, instance TEXT NOT NULL, beat_at TIMESTAMPTZ NOT NULL, info JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (service, instance)
);
