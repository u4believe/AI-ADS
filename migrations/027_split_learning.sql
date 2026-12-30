-- What Craft learns from (ads, their real results, and the patterns found in them) gets a schema of its own ({{learning}}),
-- apart from owners' data and files. The tables move as they are. A hook still names the pattern it followed, but no
-- longer through a foreign key: save_hooks checks that the pattern exists.
CREATE SCHEMA IF NOT EXISTS {{learning}};
ALTER TABLE hooks DROP CONSTRAINT IF EXISTS hooks_pattern_id_fkey;
-- Never filled in, and its type lives outside the schema, which would stop the schema moving to another database.
ALTER TABLE patterns DROP COLUMN IF EXISTS embedding;

ALTER TABLE library_ads SET SCHEMA {{learning}};
ALTER TABLE library_stats SET SCHEMA {{learning}};
ALTER TABLE patterns SET SCHEMA {{learning}};
ALTER TABLE pattern_evidence SET SCHEMA {{learning}};
ALTER TABLE swipe_ads SET SCHEMA {{learning}};
ALTER TABLE ad_imports SET SCHEMA {{learning}};
ALTER TABLE ad_results SET SCHEMA {{learning}};
ALTER TABLE ad_campaign_map SET SCHEMA {{learning}};
ALTER TABLE ad_conversion_names SET SCHEMA {{learning}};
ALTER TABLE meta_ad_accounts SET SCHEMA {{learning}};
