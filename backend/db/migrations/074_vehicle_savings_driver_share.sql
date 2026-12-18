-- contract: approved the CHECK constraints dropped and re-created here only allow MORE values than before (extra line kinds, setting keys, event kinds, a wider share range), so the previous release keeps working and can still be rolled back to
-- The driver chooses the share of net earnings set aside toward their car, from 0% to 50% (the application enforces the top). 0% is allowed; otherwise 1% or more.
ALTER TABLE vehicle_payment_plans DROP CONSTRAINT IF EXISTS vehicle_payment_plans_bps_check;
ALTER TABLE vehicle_payment_plans ADD CONSTRAINT vehicle_payment_plans_bps_check CHECK (bps = 0 OR bps BETWEEN 100 AND 9000);
ALTER TABLE vehicle_payment_events DROP CONSTRAINT IF EXISTS vehicle_payment_events_kind_check;
ALTER TABLE vehicle_payment_events ADD CONSTRAINT vehicle_payment_events_kind_check
  CHECK (kind IN ('approved', 'agreement_accepted', 'terms_changed', 'share_changed', 'suspended', 'resumed', 'completed', 'cancelled'));
