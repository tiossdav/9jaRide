-- contract: approved the two CHECK constraints below are dropped and re-created with MORE allowed values only (one extra ledger kind, one extra setting key), so the previous release keeps working and can still be rolled back to
-- "My Car — Payment in Progress": a driver who owns the car they drive but is still paying for it agrees to set aside a percentage of
-- what they earn toward the balance they still owe. The money is NOT the driver's spendable wallet and is NOT revenue: it sits in its
-- own ledger account per driver (vehicle_savings:<driver id>), taken from the driver's share of each trip by the same once-per-trip
-- deduction step that already serves business vehicles. These tables say why money moved and where each plan stands; the money itself
-- is only ever in the ledger, so the saved amount can always be checked against it.
--
-- Everything here is additive: no existing table is rewritten and no existing row changes meaning, so an older application image keeps
-- working against this schema (see docs/CI_CD.md, expand/contract).

-- ---------------------------------------------------------------- the arrangement drivers choose
ALTER TABLE vehicle_arrangements ADD COLUMN asks_payment_details boolean NOT NULL DEFAULT false;   -- the application must say what is still owed

INSERT INTO vehicle_arrangements (code, name, description, needs_vehicle_details, needs_owner_details, needs_plan, asks_payment_details, sort_order) VALUES
  ('own_payment_plan', 'My Car — Payment in Progress', $t$I am still paying for my vehicle.

The vehicle is assigned to me or being acquired by me, but I have not completed the agreed purchase or repayment. I choose or agree to a percentage of my earnings to set aside toward the remaining vehicle payment.

Earnings: The agreed amount is recorded separately as my vehicle payment contribution. It is not company revenue, a service charge, or part of the amount shared with a vehicle-owning business.$t$,
   true, false, false, true, 2);

-- The earlier "drive someone else's car" arrangement is retired from sign-up (nobody in production used it) but kept, with its own
-- wording, so any record that still points at it keeps working. Its owner-share mechanism is untouched.
UPDATE vehicle_arrangements
   SET active = false, sort_order = 5, name = 'I drive someone else''s car (older)',
       description = 'The car belongs to a person. You choose the share of your earnings that goes toward it.'
 WHERE code = 'third_party';

-- what the driver said they still owe, and the share they asked for (the share asked for is the existing driver_applications.deduction_bps)
ALTER TABLE driver_applications
  ADD COLUMN payment_outstanding_kobo bigint CHECK (payment_outstanding_kobo IS NULL OR payment_outstanding_kobo > 0);

-- ---------------------------------------------------------------- the ledger account that holds the savings
ALTER TABLE ledger_accounts DROP CONSTRAINT IF EXISTS ledger_accounts_kind_check;
ALTER TABLE ledger_accounts ADD CONSTRAINT ledger_accounts_kind_check
  CHECK (kind IN ('platform', 'wallet', 'commission', 'bonus', 'tax', 'payout', 'stakeholder', 'owner', 'vehicle_savings'));

-- ---------------------------------------------------------------- one plan per driver at a time
CREATE TABLE vehicle_payment_plans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id             uuid NOT NULL REFERENCES users(id),
  vehicle_id            uuid NOT NULL REFERENCES vehicles(id),
  application_id        uuid REFERENCES driver_applications(id),
  -- what was still owed when the plan was approved (an administrator confirms it; a later correction is a recorded event)
  outstanding_kobo      bigint NOT NULL CHECK (outstanding_kobo > 0),
  -- the share of each trip's driver earnings set aside, in basis points (2000 = 20%). Only an administrator can set or change it.
  bps                   integer NOT NULL CHECK (bps BETWEEN 100 AND 9000),
  -- awaiting_agreement: approved by an administrator, waiting for the driver to accept. Nothing is taken until the plan is active.
  status                text NOT NULL DEFAULT 'awaiting_agreement' CHECK (status IN ('awaiting_agreement', 'active', 'suspended', 'completed', 'cancelled')),
  agreement_accepted_at timestamptz,
  approved_by           uuid NOT NULL,
  approved_at           timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('active', 'suspended') OR agreement_accepted_at IS NOT NULL),      -- nothing is taken before the driver agrees
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX vehicle_payment_plans_one_live_per_driver ON vehicle_payment_plans (driver_id) WHERE status IN ('awaiting_agreement', 'active', 'suspended');
CREATE INDEX vehicle_payment_plans_status ON vehicle_payment_plans (status, created_at DESC);

-- A plan cannot be deleted, cannot be moved to another driver or car, and a finished plan (completed or cancelled) cannot be reopened.
CREATE FUNCTION vehicle_payment_plan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'payment plans are records and cannot be deleted'; END IF;
  IF OLD.status IN ('completed', 'cancelled') THEN RAISE EXCEPTION 'plan % is % and cannot change', OLD.id, OLD.status; END IF;
  IF NEW.driver_id <> OLD.driver_id OR NEW.vehicle_id <> OLD.vehicle_id OR NEW.application_id IS DISTINCT FROM OLD.application_id THEN
    RAISE EXCEPTION 'a plan belongs to one driver and one vehicle for good';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vehicle_payment_plans_guard BEFORE UPDATE OR DELETE ON vehicle_payment_plans
  FOR EACH ROW EXECUTE FUNCTION vehicle_payment_plan_guard();

-- ---------------------------------------------------------------- what was set aside, trip by trip
-- One row per trip that contributed. ride_id is UNIQUE: a trip is one earning transaction and can contribute once, however many times
-- its settlement is retried. The money moved in the ledger transaction named here (idempotency key trip:<ride id>).
CREATE TABLE vehicle_payment_contributions (
  id                    bigserial PRIMARY KEY,
  plan_id               uuid NOT NULL REFERENCES vehicle_payment_plans(id),
  driver_id             uuid NOT NULL REFERENCES users(id),
  ride_id               uuid NOT NULL UNIQUE REFERENCES rides(id),
  ledger_transaction_id uuid NOT NULL REFERENCES ledger_transactions(id),
  bps                   integer NOT NULL,
  driver_share_kobo     bigint NOT NULL CHECK (driver_share_kobo > 0),   -- what the driver earned from the trip, after commission and tax
  amount_kobo           bigint NOT NULL CHECK (amount_kobo > 0 AND amount_kobo <= driver_share_kobo),
  saved_after_kobo      bigint NOT NULL CHECK (saved_after_kobo >= amount_kobo),
  remaining_after_kobo  bigint NOT NULL CHECK (remaining_after_kobo >= 0),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_payment_contributions_plan ON vehicle_payment_contributions (plan_id, id DESC);
CREATE INDEX vehicle_payment_contributions_driver ON vehicle_payment_contributions (driver_id, created_at DESC);
CREATE TRIGGER vehicle_payment_contributions_append_only BEFORE UPDATE OR DELETE ON vehicle_payment_contributions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- who changed what
CREATE TABLE vehicle_payment_events (
  id         bigserial PRIMARY KEY,
  plan_id    uuid NOT NULL REFERENCES vehicle_payment_plans(id),
  kind       text NOT NULL CHECK (kind IN ('approved', 'agreement_accepted', 'terms_changed', 'suspended', 'resumed', 'completed', 'cancelled')),
  actor_id   uuid,                                  -- the staff member or the driver; empty when the system did it (a plan paid off)
  actor_kind text NOT NULL CHECK (actor_kind IN ('staff', 'driver', 'system')),
  reason     text,
  detail     jsonb NOT NULL DEFAULT '{}'::jsonb,    -- before and after values for a change of terms
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_payment_events_plan ON vehicle_payment_events (plan_id, id);
CREATE TRIGGER vehicle_payment_events_append_only BEFORE UPDATE OR DELETE ON vehicle_payment_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- ---------------------------------------------------------------- the percentage an administrator proposes by default
-- A setting like commission: proposed by one administrator, approved by another, never edited once approved. defaultBps is what the
-- approval form starts with; maxBps is the most any plan may take.
ALTER TABLE setting_versions DROP CONSTRAINT setting_versions_key_check;
ALTER TABLE setting_versions ADD CONSTRAINT setting_versions_key_check CHECK (key IN ('revenue', 'cancellation', 'service_area', 'vehicle_savings'));
INSERT INTO setting_versions (key, value, effective_from, created_by, approved_by, approved_at) VALUES
  ('vehicle_savings', '{"defaultBps": 2000, "maxBps": 5000}', '1970-01-01', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now());
