-- Owners' own TikTok and Google Ads accounts, connected read-only with the platform's sign-in (OAuth). The tokens are
-- stored encrypted (src/core/secrets.ts); results are kept per business and never shared with other businesses.
CREATE TABLE ad_connections (
  id              BIGSERIAL PRIMARY KEY,
  client_id       TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  platform        TEXT NOT NULL CHECK (platform IN ('tiktok', 'google_ads')),
  status          TEXT NOT NULL CHECK (status IN ('connected', 'needs_reconnect')),
  token_box       TEXT NOT NULL,                -- encrypted {access_token, refresh_token, expires_at}
  accounts        JSONB NOT NULL DEFAULT '[]',  -- [{id, name, currency}] the sign-in can read
  account_id      TEXT,                         -- the one the owner chose
  account_name    TEXT,
  currency        TEXT,
  last_synced_at  TIMESTAMPTZ,
  synced_until    DATE,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (client_id, platform)
);

-- One-time values that tie a sign-in back to the business that started it (protects against forged sign-ins).
CREATE TABLE oauth_states (
  state       TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  platform    TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Daily results per ad from a connected account. Money is in the account's own currency, in micro-units.
CREATE TABLE connected_ad_results (
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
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
);
