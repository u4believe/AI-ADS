-- Clients' identifying details stay out of everything Craft learns from. The AI and Craft's own models see only the
-- cleaned words of an ad from a connected account, and only after a person has checked that wording.
CREATE TABLE client_details (
  name        TEXT PRIMARY KEY,         -- a business, brand, estate, programme or person to remove wherever it appears
  added_by    TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE checked_wordings (
  words_key   TEXT PRIMARY KEY,         -- fingerprint of the exact original words: changed words must be checked again
  checked_by  TEXT NOT NULL,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE library_ads ADD COLUMN clean_text TEXT;
ALTER TABLE library_ads ADD COLUMN clean_headline TEXT;
ALTER TABLE library_ads ADD COLUMN words_checked BOOLEAN NOT NULL DEFAULT false;

-- A model may only ever be given the cleaned words, and never the account, the price, the cost or the profit.
DROP VIEW training_examples;
CREATE VIEW training_examples AS
  SELECT a.id, a.business_type, a.platform, a.market, a.format, a.clean_text AS ad_text, a.clean_headline AS headline, a.call_to_action,
         (a.performance->>'kind') AS result_kind, (a.performance->>'cost_per_result_ngn')::float AS cost_per_result_ngn, a.outcome,
         a.permission_by, a.permission_at, COALESCE(m.text_origin, 'unknown') AS text_origin,
         (COALESCE(m.text_origin, 'unknown') = 'human') AS may_train_writer
  FROM library_ads a LEFT JOIN meta_ad_accounts m ON m.id = a.account_id
  WHERE a.permission = 'training' AND a.words_checked;
