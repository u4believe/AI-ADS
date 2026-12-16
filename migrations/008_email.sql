-- Emails Craft sends: login codes and plan reminders. One row per attempt, so a delivery problem can be traced and a
-- reminder is never sent twice for the same plan period (dedupe_key). Cleared when the owner deletes their data.
CREATE TABLE email_log (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT REFERENCES businesses(id) ON DELETE CASCADE,
  to_address   TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- login_code, plan_ending, plan_ended
  dedupe_key   TEXT,                       -- e.g. plan_ending:<client>:<period end>; one successful send per key
  provider     TEXT NOT NULL,
  provider_id  TEXT,
  status       TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX email_log_once ON email_log (dedupe_key) WHERE status = 'sent' AND dedupe_key IS NOT NULL;
CREATE INDEX email_log_to ON email_log (to_address, created_at);
