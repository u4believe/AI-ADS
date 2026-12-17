-- Exchange rates Craft has fetched, newest last. The margin is applied when a rate is used, never stored, so the
-- record shows the market rate exactly as the source published it.
CREATE TABLE fx_rates (
  id           BIGSERIAL PRIMARY KEY,
  base         TEXT NOT NULL,
  quote        TEXT NOT NULL,
  rate         NUMERIC(14, 6) NOT NULL CHECK (rate > 0),
  source       TEXT NOT NULL,
  published_at TIMESTAMPTZ,              -- when the source last updated it
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX fx_rates_latest ON fx_rates (base, quote, fetched_at DESC);
