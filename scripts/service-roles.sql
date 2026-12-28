-- Stage 2: a separate database login for each service, so billing and media can only touch their own schema.
-- Run once on Supabase (SQL editor, or psql as postgres) AFTER the app has started once (so the schemas exist), with
-- strong passwords of your own in place of the two placeholders. Then give each Railway service its own address:
--   billing: BILLING_DATABASE_URL = the session pooler address with user craft_billing.<project-ref> and its password
--   media:   MEDIA_DATABASE_URL   = the same with user craft_media.<project-ref>
--   connections: CONNECTIONS_DATABASE_URL = the same with user craft_connections.<project-ref>
-- Core keeps using DATABASE_URL (the postgres user), which also applies the migrations.

CREATE ROLE craft_billing LOGIN PASSWORD 'REPLACE_WITH_A_STRONG_PASSWORD_1';
CREATE ROLE craft_media   LOGIN PASSWORD 'REPLACE_WITH_A_STRONG_PASSWORD_2';
CREATE ROLE craft_connections LOGIN PASSWORD 'REPLACE_WITH_A_STRONG_PASSWORD_3';

-- Nothing in core's schema for either of them.
REVOKE ALL ON SCHEMA public FROM craft_billing, craft_media, craft_connections;

GRANT USAGE, CREATE ON SCHEMA billing TO craft_billing;
GRANT ALL ON ALL TABLES IN SCHEMA billing TO craft_billing;
GRANT ALL ON ALL SEQUENCES IN SCHEMA billing TO craft_billing;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA billing TO craft_billing;
ALTER DEFAULT PRIVILEGES IN SCHEMA billing GRANT ALL ON TABLES TO craft_billing;
ALTER DEFAULT PRIVILEGES IN SCHEMA billing GRANT ALL ON SEQUENCES TO craft_billing;
-- The ledger stays append-only for billing too: its guards refuse UPDATE and DELETE whoever asks.

GRANT USAGE, CREATE ON SCHEMA media TO craft_media;
GRANT ALL ON ALL TABLES IN SCHEMA media TO craft_media;
GRANT ALL ON ALL SEQUENCES IN SCHEMA media TO craft_media;
ALTER DEFAULT PRIVILEGES IN SCHEMA media GRANT ALL ON TABLES TO craft_media;
ALTER DEFAULT PRIVILEGES IN SCHEMA media GRANT ALL ON SEQUENCES TO craft_media;

-- The connections service: the only login that can read ad-account tokens.
GRANT USAGE, CREATE ON SCHEMA connections TO craft_connections;
GRANT ALL ON ALL TABLES IN SCHEMA connections TO craft_connections;
GRANT ALL ON ALL SEQUENCES IN SCHEMA connections TO craft_connections;
ALTER DEFAULT PRIVILEGES IN SCHEMA connections GRANT ALL ON TABLES TO craft_connections;
ALTER DEFAULT PRIVILEGES IN SCHEMA connections GRANT ALL ON SEQUENCES TO craft_connections;

-- Core no longer needs billing's or media's tables either; once both services run on their own logins you can also:
-- REVOKE ALL ON ALL TABLES IN SCHEMA billing, media FROM postgres;  (only if core does not run them in one process)
