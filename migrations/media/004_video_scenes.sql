-- Videos longer than one clip (the model makes at most 30 s) are made as scenes, then joined (src/services/media/scenes.ts).
ALTER TABLE creatives ADD COLUMN IF NOT EXISTS seconds INT;   -- the length the owner chose; empty: Craft decides
CREATE TABLE IF NOT EXISTS video_scenes (
  id          BIGSERIAL PRIMARY KEY,
  creative_id BIGINT NOT NULL REFERENCES creatives(id) ON DELETE CASCADE,
  n           INT NOT NULL,
  prompt      TEXT NOT NULL,
  seconds     INT NOT NULL,
  aspect      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'starting', 'rendering', 'ready', 'failed')),
  attempts    INT NOT NULL DEFAULT 0,
  video_job   TEXT,
  mime        TEXT,
  data        BYTEA,
  blob_key    TEXT,
  error       TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (creative_id, n)
);
