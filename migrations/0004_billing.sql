-- Payments and subscriptions. Amounts are in the currency's smallest unit, times are UTC milliseconds.
-- version is the event time in microseconds, so late or repeated notifications never undo newer ones.
-- No card details are stored. These tables do not reference users: they stay after an account is deleted.
ALTER TABLE grants ADD COLUMN payment_id TEXT;
ALTER TABLE grants ADD COLUMN subscription_id TEXT;
ALTER TABLE grants ADD COLUMN revoked_at INTEGER; -- refunded or disputed
CREATE UNIQUE INDEX grants_payment ON grants (payment_id);
CREATE INDEX grants_subscription ON grants (subscription_id, starts_at);

ALTER TABLE users ADD COLUMN disputed_at INTEGER; -- first chargeback

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  product TEXT CHECK (product IN ('pro', 'pack')),
  status TEXT NOT NULL CHECK (status IN ('open', 'failed', 'past_due', 'completed', 'canceled')),
  subscription_id TEXT,
  customer_id TEXT,
  currency TEXT,
  subtotal INTEGER,
  tax INTEGER,
  total INTEGER,
  fee INTEGER,
  internal INTEGER NOT NULL, -- 1 for tests and our own purchases: never counted as revenue or customers
  created_at INTEGER NOT NULL,
  failed_at INTEGER,
  completed_at INTEGER,
  version INTEGER NOT NULL
) STRICT;
CREATE INDEX payments_user ON payments (user_id, created_at);
-- One unpaid order per product, so two tabs cannot buy two subscriptions.
CREATE UNIQUE INDEX payments_open ON payments (user_id, product) WHERE status = 'open';

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  renews_at INTEGER,
  cancel_at INTEGER, -- set when it will end without renewing
  past_due_at INTEGER,
  canceled_at INTEGER,
  version INTEGER NOT NULL
) STRICT;
CREATE INDEX subscriptions_user ON subscriptions (user_id);

-- Refunds and chargebacks.
CREATE TABLE adjustments (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  subscription_id TEXT,
  customer_id TEXT,
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  currency TEXT NOT NULL,
  tax INTEGER NOT NULL,
  total INTEGER NOT NULL,
  fee INTEGER, -- fee on this adjustment
  retained_fee INTEGER, -- fee on the original payment that is not returned
  chargeback_fee INTEGER,
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL
) STRICT;
CREATE INDEX adjustments_payment ON adjustments (payment_id);

CREATE TABLE billing_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  subject TEXT NOT NULL, -- the payment, subscription or adjustment it is about
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'stale', 'ignored', 'review'))
) STRICT;

-- Waiting for a person. Nothing listed here has granted anything by itself.
CREATE TABLE billing_issues (
  reason TEXT NOT NULL,
  subject TEXT NOT NULL,
  event_id TEXT,
  user_id TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  note TEXT,
  PRIMARY KEY (reason, subject)
) STRICT, WITHOUT ROWID;
