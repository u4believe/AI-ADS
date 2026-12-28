-- Billing's outbox and inbox (src/platform/outbox.ts, inbox.ts). Its tables arrive from core's migration 021.
CREATE TABLE IF NOT EXISTS outbox (
  seq         BIGSERIAL PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  type        TEXT NOT NULL,
  source      TEXT NOT NULL,
  data        JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS inbox (
  event_id     TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  handled_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
