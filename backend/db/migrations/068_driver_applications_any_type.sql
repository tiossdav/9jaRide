-- contract: approved widens the rule on a driver application's ride type from two fixed types to any type except package; the previous release only ever sends regular or comfort, which are still allowed, so a rollback is safe.
-- A driver may sign up for any ride type an admin has made, not only Regular or Comfort. Which ones are offered is decided by the switches on the
-- Asset Type page (the server checks); parcel delivery is still never something sign-up asks for.
ALTER TABLE driver_applications DROP CONSTRAINT IF EXISTS driver_applications_requested_category;
ALTER TABLE driver_applications ADD CONSTRAINT driver_applications_requested_category CHECK (vehicle_category <> 'package');
