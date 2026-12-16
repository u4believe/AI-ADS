-- Renewing plans through Paystack subscriptions. One row per Paystack subscription, as Paystack reports it, so a
-- business's renewal can be cancelled (code + email token), resumed, or its card updated. Rows arrive by webhook in any
-- order relative to the first charge, so they are matched to a business through the Paystack customer code.
CREATE TABLE paystack_subscriptions (
  subscription_code  TEXT PRIMARY KEY,
  customer_code      TEXT NOT NULL,
  email_token        TEXT,
  paystack_plan_code TEXT,
  status             TEXT NOT NULL,          -- Paystack's own word: active, non-renewing, attention, complete, cancelled
  next_payment_date  TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX paystack_subscriptions_customer ON paystack_subscriptions (customer_code);
