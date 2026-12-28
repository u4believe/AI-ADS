-- Sign-in for the mobile app (and any other API client): short-lived access tokens and rotating refresh tokens,
-- both stored only as hashes. One sign-in on one device is one "family"; signing out ends the family.
CREATE TABLE api_refresh_tokens (
  token_hash  TEXT PRIMARY KEY,
  family      TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device      TEXT,
  used        BOOLEAN NOT NULL DEFAULT false,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX api_refresh_tokens_family ON api_refresh_tokens (family);

CREATE TABLE api_access_tokens (
  token_hash  TEXT PRIMARY KEY,
  family      TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX api_access_tokens_family ON api_access_tokens (family);

-- Devices that receive push notifications (Firebase Cloud Messaging for Android; APNs later for iPhone).
CREATE TABLE push_devices (
  token         TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform      TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  family        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user ON push_devices (user_id);

-- Every push sent or attempted, so delivery problems can be traced and nothing is sent twice.
CREATE TABLE push_log (
  id          BIGSERIAL PRIMARY KEY,
  user_id     TEXT,
  kind        TEXT NOT NULL,
  dedupe_key  TEXT,
  status      TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'printed')),
  devices     INT NOT NULL DEFAULT 0,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX push_log_dedupe ON push_log (dedupe_key) WHERE dedupe_key IS NOT NULL;
