-- Owners can connect their Meta ad account (Facebook and Instagram) the same way as TikTok and Google Ads.
ALTER TABLE ad_connections DROP CONSTRAINT ad_connections_platform_check;
ALTER TABLE ad_connections ADD CONSTRAINT ad_connections_platform_check CHECK (platform IN ('meta', 'tiktok', 'google_ads'));
-- When access ends for platforms without a refresh (Meta: about 60 days), so owners are told before it does.
ALTER TABLE ad_connections ADD COLUMN access_ends_at TIMESTAMPTZ;
