-- What Craft may do with each ad, who said so and when:
--   pending   nobody has said yet: stored, but not learned from
--   patterns  the AI may break it down; Craft keeps the general structure, never its wording
--   training  the above, and it may be used to train a model of Craft's own
--   refused   never learned from
-- An ad from a connected account follows the account's answer until it is given one of its own (permission_own).
ALTER TABLE library_ads ADD COLUMN permission TEXT NOT NULL DEFAULT 'pending' CHECK (permission IN ('pending', 'patterns', 'training', 'refused'));
ALTER TABLE library_ads ADD COLUMN permission_note TEXT;
ALTER TABLE library_ads ADD COLUMN permission_by TEXT;
ALTER TABLE library_ads ADD COLUMN permission_at TIMESTAMPTZ;
ALTER TABLE library_ads ADD COLUMN permission_own BOOLEAN NOT NULL DEFAULT false;
-- The connected account an ad came from, and its picture's key when the picture is in the learning bucket.
ALTER TABLE library_ads ADD COLUMN account_id TEXT;
ALTER TABLE library_ads ADD COLUMN blob_key TEXT;
CREATE INDEX library_ads_account ON library_ads (account_id) WHERE account_id IS NOT NULL;

ALTER TABLE meta_ad_accounts ADD COLUMN permission TEXT NOT NULL DEFAULT 'pending' CHECK (permission IN ('pending', 'patterns', 'training', 'refused'));
ALTER TABLE meta_ad_accounts ADD COLUMN permission_note TEXT;
ALTER TABLE meta_ad_accounts ADD COLUMN permission_by TEXT;
ALTER TABLE meta_ad_accounts ADD COLUMN permission_at TIMESTAMPTZ;

UPDATE library_ads SET account_id = 'act_' || substring(url from 'act=(\d+)') WHERE source = 'meta_account' AND url ~ 'act=\d+';
-- Ads anyone can see in a public ad library: studied for their structure, as before. Not for training.
UPDATE library_ads SET permission = 'patterns', permission_note = 'Shown publicly in an ad library', permission_by = 'default', permission_at = now() WHERE source <> 'meta_account';
