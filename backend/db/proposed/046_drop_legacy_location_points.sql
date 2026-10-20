-- PROPOSED. Apply only after 045 has been live for at least one full release with no rollback, and a backup exists.
-- This is the "contract" step: once it runs, the rollback script for 045 no longer works, and an application image older than
-- 045 is still compatible (it only ever used the table name driver_location_points).
DROP TABLE driver_location_points_legacy;
