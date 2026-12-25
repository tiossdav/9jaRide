-- A driver says the cash for a finished trip was not handed over. The trip's money is taken back (the fees the driver was charged when the trip ended are
-- reversed) and stays out of the driver's earnings until support settles it: the driver was paid after all (RECEIVED), or the rider is billed (BILLED).
-- One row per trip. Additive: a new table, nothing existing changes.
CREATE TABLE ride_cash_issues (
  ride_id           uuid PRIMARY KEY REFERENCES rides(id),
  driver_id         uuid NOT NULL REFERENCES users(id),
  rider_id          uuid NOT NULL REFERENCES users(id),
  status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'BILL_PENDING', 'RECEIVED', 'BILLED')),
  ticket_id         uuid REFERENCES support_tickets(id),
  opened_at         timestamptz NOT NULL DEFAULT now(),
  bill_requested_by uuid REFERENCES staff_users(id),
  bill_requested_at timestamptz,
  bill_reason       text,
  decided_by        uuid REFERENCES staff_users(id),
  decided_at        timestamptz,
  decision_note     text,
  resolved_at       timestamptz,
  resolved_by       text CHECK (resolved_by IN ('driver', 'support', 'billing'))
);
CREATE INDEX ride_cash_issues_open ON ride_cash_issues (opened_at) WHERE status IN ('OPEN', 'BILL_PENDING');
CREATE INDEX ride_cash_issues_driver ON ride_cash_issues (driver_id, opened_at DESC);
