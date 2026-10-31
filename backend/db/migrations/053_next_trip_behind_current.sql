-- contract: approved relaxes "one active ride per driver" to "one current ride and one waiting behind it". Only widens what is allowed; the previous release never creates a waiting ride, so a rollback is safe.
--
-- A driver 1 km from finishing a trip may accept one more. That ride is DRIVER_ASSIGNED with follows_ride_id pointing at the trip it waits behind; when that trip ends, follows_ride_id is cleared
-- and it becomes the current ride. The current trip's fare is not touched by any of this.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS follows_ride_id uuid REFERENCES rides(id);

DROP INDEX IF EXISTS rides_one_active_per_driver;
CREATE UNIQUE INDEX rides_one_active_per_driver ON rides (driver_id)
  WHERE driver_id IS NOT NULL AND follows_ride_id IS NULL AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT');
CREATE UNIQUE INDEX IF NOT EXISTS rides_one_waiting_per_driver ON rides (driver_id)
  WHERE driver_id IS NOT NULL AND follows_ride_id IS NOT NULL AND status = 'DRIVER_ASSIGNED';
