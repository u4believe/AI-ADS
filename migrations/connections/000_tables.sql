-- The connections service's own tables, created here when it runs on a database of its own
-- (CONNECTIONS_DATABASE_URL on another server). On the shared server they already exist (moved there by core's
-- migration 024) and nothing here changes them.
CREATE TABLE IF NOT EXISTS ad_connections (
  id              BIGSERIAL PRIMARY KEY,
  client_id       TEXT NOT NULL,
  platform        TEXT NOT NULL CHECK (platform IN ('meta', 'tiktok', 'google_ads')),
  status          TEXT NOT NULL CHECK (status IN ('connected', 'needs_reconnect')),
  token_box       TEXT NOT NULL,
  accounts        JSONB NOT NULL DEFAULT '[]',
  account_id      TEXT,
  account_name    TEXT,
  currency        TEXT,
  last_synced_at  TIMESTAMPTZ,
  synced_until    DATE,
  last_error      TEXT,
  access_ends_at  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client_id, platform)
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state       TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL,
  platform    TEXT NOT NULL,
  return_to   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS token_handouts (
  id BIGSERIAL PRIMARY KEY, client_id TEXT NOT NULL, platform TEXT NOT NULL, caller TEXT NOT NULL, purpose TEXT NOT NULL,
  request_id TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox (
  seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, source TEXT NOT NULL, data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS inbox (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, handled_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS http_stats (
  minute TIMESTAMPTZ NOT NULL, service TEXT NOT NULL, instance TEXT NOT NULL, route TEXT NOT NULL,
  total INT NOT NULL DEFAULT 0, errors INT NOT NULL DEFAULT 0, slow INT NOT NULL DEFAULT 0, total_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (minute, service, instance, route)
);
CREATE TABLE IF NOT EXISTS heartbeats (
  service TEXT NOT NULL, instance TEXT NOT NULL, beat_at TIMESTAMPTZ NOT NULL, info JSONB NOT NULL DEFAULT '{}',
  PRIMARY KEY (service, instance)
);

-- Each connected ad's daily results, split by month from the start (like migrations/connections/002 does to an existing one).
DO $$
DECLARE m date := date_trunc('month', now())::date; last date := date_trunc('month', now() + interval '3 months')::date;
BEGIN
  IF to_regclass('connected_ad_results') IS NOT NULL THEN RETURN; END IF;
  CREATE TABLE connected_ad_results (
    client_id    TEXT NOT NULL,
    platform     TEXT NOT NULL,
    account_id   TEXT NOT NULL,
    ad_id        TEXT NOT NULL,
    day          DATE NOT NULL,
    ad_name      TEXT,
    ad_text      TEXT,
    spend_micro  BIGINT NOT NULL DEFAULT 0,
    impressions  BIGINT NOT NULL DEFAULT 0,
    clicks       BIGINT NOT NULL DEFAULT 0,
    results      NUMERIC NOT NULL DEFAULT 0,
    PRIMARY KEY (client_id, platform, account_id, ad_id, day)
  ) PARTITION BY RANGE (day);
  WHILE m <= last LOOP
    EXECUTE format('CREATE TABLE %I PARTITION OF connected_ad_results FOR VALUES FROM (%L) TO (%L)', 'connected_ad_results_p' || to_char(m, 'YYYYMM'), m, (m + interval '1 month')::date);
    m := (m + interval '1 month')::date;
  END LOOP;
  CREATE TABLE connected_ad_results_p_default PARTITION OF connected_ad_results DEFAULT;
END $$;
