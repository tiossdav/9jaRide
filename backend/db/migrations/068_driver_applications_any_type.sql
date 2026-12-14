-- A driver may sign up for any ride type an admin has made, not only Regular or Comfort. Which ones are offered is decided by the switches on the
-- Asset Type page (the server checks); parcel delivery is still never something sign-up asks for.
ALTER TABLE driver_applications DROP CONSTRAINT IF EXISTS driver_applications_requested_category;
ALTER TABLE driver_applications ADD CONSTRAINT driver_applications_requested_category CHECK (vehicle_category <> 'package');
