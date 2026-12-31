-- What each owner was offered and what they chose or changed, step by step. Kept with their campaign, so "Delete my
-- data" removes it. Nothing here is used to train anything: may_train stays false until the owner has agreed.
CREATE TABLE campaign_choices (
  campaign_id    TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id      TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  stage          TEXT NOT NULL CHECK (stage IN ('offer', 'angle', 'hook')),
  business_type  TEXT,
  options        JSONB NOT NULL,        -- everything shown, as first written (before the owner's edits)
  chosen_ids     JSONB NOT NULL,
  owner_edit     JSONB,                 -- the owner's own changes, when they made any
  written_by     TEXT,                  -- the AI model that wrote the options; null when unknown
  may_train      BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, stage)
);
CREATE INDEX campaign_choices_client ON campaign_choices (client_id);

-- Craft's own judge, in silent mode: what it thought of each finished ad beside the Critic's score. Never shown to owners.
CREATE TABLE judge_shadow (
  hook_id       TEXT NOT NULL REFERENCES hooks(id) ON DELETE CASCADE,
  campaign_id   TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform      TEXT NOT NULL,
  win_chance    REAL NOT NULL,
  critic_score  REAL,
  model_id      BIGINT NOT NULL,        -- learning.judge_models
  made_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (hook_id, platform)
);
CREATE INDEX judge_shadow_campaign ON judge_shadow (campaign_id);
