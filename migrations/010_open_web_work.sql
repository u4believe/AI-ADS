-- The agency work for open-web buying, kept so the owner can come back to it: media plans, creative briefs and
-- tracking plans, each saved as asked for and as produced. One business's work; gone when the business is deleted.
CREATE TABLE open_web_work (
  id         BIGSERIAL PRIMARY KEY,
  client_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('media_plan', 'creative_brief', 'tracking_plan')),
  input      JSONB NOT NULL,
  output     JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX open_web_work_latest ON open_web_work (client_id, kind, created_at DESC);
