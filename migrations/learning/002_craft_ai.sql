-- Who wrote the words of an account's ads. A model that writes may only be trained on human writing: AI providers can
-- restrict training on what their models wrote.
ALTER TABLE meta_ad_accounts ADD COLUMN text_origin TEXT NOT NULL DEFAULT 'unknown' CHECK (text_origin IN ('unknown', 'human', 'mixed', 'ai'));

-- The training record for ads: only those with permission for training, with where their words came from.
CREATE VIEW training_examples AS
  SELECT a.id, a.account_id, a.business_type, a.platform, a.market, a.format, a.ad_text, a.headline, a.call_to_action, a.performance,
         a.started_on, a.stopped_on, a.permission_by, a.permission_at, COALESCE(m.text_origin, 'unknown') AS text_origin,
         (COALESCE(m.text_origin, 'unknown') = 'human') AS may_train_writer
  FROM library_ads a LEFT JOIN meta_ad_accounts m ON m.id = a.account_id
  WHERE a.permission = 'training';

-- What experienced ad creators told us, question by question. "team": kept for the team, never given to the AI.
CREATE TABLE expert_answers (
  id           TEXT PRIMARY KEY,        -- the question's id on the page
  topic        TEXT,
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  used_for     JSONB NOT NULL DEFAULT '[]',  -- the steps that see it: offer, angle, hook, copy, tracking
  audience     TEXT NOT NULL CHECK (audience IN ('ai', 'team')),
  answered_at  TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Craft's own judge: a small model that guesses which ads will win. Every version is kept with how it did.
CREATE TABLE judge_models (
  id            BIGSERIAL PRIMARY KEY,
  features      TEXT NOT NULL,           -- the version of the feature list
  weights       JSONB NOT NULL,
  data_key      TEXT NOT NULL,           -- fingerprint of what it learned from: unchanged data, no new version
  ad_ids        JSONB NOT NULL,          -- so a withdrawn ad takes the versions that saw it with it
  wordings      JSONB NOT NULL,
  trained_on    INT NOT NULL,
  test          JSONB NOT NULL,          -- results on the test ads it never sees
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE judge_predictions (
  ad_id         TEXT PRIMARY KEY REFERENCES library_ads(id) ON DELETE CASCADE,
  model_id      BIGINT REFERENCES judge_models(id) ON DELETE SET NULL,
  win_chance    REAL NOT NULL,
  usual_chance  REAL NOT NULL,           -- the plain guess to beat: how often ads win at all
  seen_wording  BOOLEAN NOT NULL,        -- it had learned from another ad with the same opening
  made_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  outcome       TEXT CHECK (outcome IN ('winner', 'loser')),
  settled_at    TIMESTAMPTZ
);
