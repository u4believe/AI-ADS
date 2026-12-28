-- Usage of the web app and the mobile app, measured apart (src/core/activity.ts). Kept small on purpose:
-- hourly totals per client and screen (no user in them), one row per user per client per day, and monthly totals per
-- business once daily rows are older than 13 months. No IP addresses, no devices, nothing owners type.
CREATE TABLE usage_hourly (
  hour      TIMESTAMPTZ NOT NULL,
  client    TEXT NOT NULL,           -- web | android | ios | unknown
  screen    TEXT NOT NULL,           -- a page (/campaigns/:id) or an app screen or endpoint, never with ids in it
  views     INT NOT NULL DEFAULT 0,
  errors    INT NOT NULL DEFAULT 0,
  slow      INT NOT NULL DEFAULT 0,
  total_ms  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, client, screen)
);
CREATE TABLE usage_daily (
  day          DATE NOT NULL,
  client       TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  business_id  TEXT,
  version      TEXT,                 -- the app version last seen that day
  views        INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, client, user_id)
);
CREATE INDEX usage_daily_business ON usage_daily (business_id, day);
CREATE TABLE usage_monthly (
  month        DATE NOT NULL,
  client       TEXT NOT NULL,
  business_id  TEXT NOT NULL,
  active_days  INT NOT NULL,
  views        INT NOT NULL,
  PRIMARY KEY (month, client, business_id)
);
