-- Follow-up questions the AI asks a business after the main interview: up to three, specific to that business.
-- Their answers join the business profile every later stage reads.
CREATE TABLE interview_followups (
  id           BIGSERIAL PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  round        INT NOT NULL,                 -- which generation (at most three per business)
  position     INT NOT NULL,
  question     TEXT NOT NULL,
  why          TEXT,
  answer       TEXT,
  skipped      BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at  TIMESTAMPTZ
);
CREATE INDEX interview_followups_client ON interview_followups (client_id, round, position);

-- Business-level jobs (the follow-up questions) have no campaign.
ALTER TABLE jobs ALTER COLUMN campaign_id DROP NOT NULL;
