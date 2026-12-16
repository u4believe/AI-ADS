-- Pattern memory: every analysed ad teaches the pattern library, winners and losers alike.
-- An ad's outcome comes from how long it ran (long-running ads usually pay; ads stopped within days usually did not).
-- A pattern's strength comes from the outcomes of every ad that showed it, and patterns mostly seen in losers
-- are shown to the writers as "did not last — avoid".

ALTER TABLE library_ads ADD COLUMN outcome TEXT CHECK (outcome IN ('winner', 'loser', 'unproven'));

ALTER TABLE patterns
  ADD COLUMN winners INT NOT NULL DEFAULT 0,      -- ads that showed it and ran 30+ days
  ADD COLUMN losers INT NOT NULL DEFAULT 0,       -- ads that showed it and stopped within a week
  ADD COLUMN unproven INT NOT NULL DEFAULT 0,     -- ads that showed it, outcome not known yet
  ADD COLUMN why_it_fails TEXT;                   -- the weak spots seen in the ads where it did not last

-- Which ads showed which pattern, and with what outcome. Counts on patterns are recomputed from this.
CREATE TABLE pattern_evidence (
  pattern_id  TEXT NOT NULL REFERENCES patterns(id) ON DELETE CASCADE,
  ad_id       TEXT NOT NULL REFERENCES library_ads(id) ON DELETE CASCADE,
  outcome     TEXT NOT NULL CHECK (outcome IN ('winner', 'loser', 'unproven')),
  PRIMARY KEY (pattern_id, ad_id)
);
CREATE INDEX pattern_evidence_ad ON pattern_evidence (ad_id);
