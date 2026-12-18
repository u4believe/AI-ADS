-- Suggested interview answers drawn from a connected Meta ad account. Never answers on their own: the owner sees each
-- one pre-filled, with where it came from, and saves it (or changes it) themselves.
CREATE TABLE interview_suggestions (
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  question    TEXT NOT NULL,
  value       TEXT NOT NULL,
  source      TEXT NOT NULL,                -- 'meta'
  evidence    TEXT,                         -- what it was based on, shown to the owner
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, question)
);
