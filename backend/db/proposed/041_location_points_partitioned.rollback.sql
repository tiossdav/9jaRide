-- EMERGENCY ONLY, run by hand by the migrator role; never by the migration runner. Undoes 040 while 041 has NOT been applied.
-- Puts the pre-040 table back, including the rows recorded since, and forgets the partitions. Points already archived stay in
-- trip_trail_archive (nothing reads that table, so leaving it is harmless).
BEGIN;
LOCK TABLE driver_location_points IN ACCESS EXCLUSIVE MODE;
INSERT INTO driver_location_points_legacy (driver_id, recorded_at, location, accuracy_m, speed_kmh, received_at)
SELECT driver_id, recorded_at, location, accuracy_m, speed_kmh, received_at FROM driver_location_points
ON CONFLICT (driver_id, recorded_at) DO NOTHING;
DROP TABLE driver_location_points;          -- takes the partitions with it
DROP FUNCTION ensure_location_partitions(integer), retire_location_partitions(integer);
ALTER TABLE driver_location_points_legacy RENAME TO driver_location_points;
ALTER TABLE driver_location_points RENAME CONSTRAINT driver_location_points_legacy_pkey TO driver_location_points_pkey;
ALTER TABLE driver_location_points RENAME CONSTRAINT driver_location_points_legacy_driver_id_fkey TO driver_location_points_driver_id_fkey;
ALTER INDEX driver_location_points_legacy_received RENAME TO driver_location_points_received;
DELETE FROM schema_migrations WHERE name = '041_location_points_partitioned.sql';
COMMIT;
