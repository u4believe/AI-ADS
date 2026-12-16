-- Buying on open websites: site reports, the human checks behind them, fraud audits, and direct bookings held in
-- escrow until delivery is measured. Everything belongs to one business; nothing is shared between businesses.

CREATE TABLE site_reports (
  id             BIGSERIAL PRIMARY KEY,
  client_id      TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  domain         TEXT NOT NULL,
  bucket         TEXT NOT NULL,
  verdict        TEXT NOT NULL,
  quality_score  INT NOT NULL,
  report         JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX site_reports_domain ON site_reports (client_id, domain, created_at DESC);

-- What a person found out that a machine cannot: live analytics seen, traffic claimed, CAC, ad tag accepted, sightings.
CREATE TABLE site_manual_checks (
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  domain      TEXT NOT NULL,
  checks      JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, domain)
);

CREATE TABLE open_web_bookings (
  id                    TEXT PRIMARY KEY,
  client_id             TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  domain                TEXT NOT NULL,
  route_id              TEXT NOT NULL,
  amount_kobo           BIGINT NOT NULL CHECK (amount_kobo > 0),
  term_days             INT NOT NULL CHECK (term_days > 0),
  flight_start          DATE NOT NULL,
  committed_impressions BIGINT,
  first_with_publisher  BOOLEAN NOT NULL,
  quality_score         INT,
  site_report_id        BIGINT REFERENCES site_reports(id),
  guardrails            JSONB NOT NULL,
  status                TEXT NOT NULL CHECK (status IN ('blocked', 'awaiting_funding', 'held', 'partially_released', 'released', 'refunded', 'cancelled')),
  provider_ref          TEXT UNIQUE,
  description           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX open_web_bookings_client ON open_web_bookings (client_id, created_at DESC);
CREATE INDEX open_web_bookings_domain ON open_web_bookings (domain);

CREATE TABLE open_web_milestones (
  booking_id   TEXT NOT NULL REFERENCES open_web_bookings(id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  position     INT NOT NULL,
  label        TEXT NOT NULL,
  share_pct    INT NOT NULL,
  amount_kobo  BIGINT NOT NULL,
  condition    TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('pending', 'released', 'forfeited')),
  evidence     JSONB,
  decided_by   TEXT,
  decided_at   TIMESTAMPTZ,
  PRIMARY KEY (booking_id, id)
);

-- Every change to a booking, for good: who did what and why. Nobody can edit or delete it.
CREATE TABLE open_web_booking_events (
  id          BIGSERIAL PRIMARY KEY,
  booking_id  TEXT NOT NULL REFERENCES open_web_bookings(id) ON DELETE CASCADE,
  event       TEXT NOT NULL,
  detail      TEXT NOT NULL,
  actor       TEXT NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER open_web_booking_events_append_only BEFORE UPDATE ON open_web_booking_events FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE open_web_audits (
  id          BIGSERIAL PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  booking_id  TEXT REFERENCES open_web_bookings(id) ON DELETE SET NULL,
  domain      TEXT NOT NULL,
  input       JSONB NOT NULL,
  result      JSONB NOT NULL,
  verdict     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX open_web_audits_booking ON open_web_audits (booking_id, created_at DESC);
