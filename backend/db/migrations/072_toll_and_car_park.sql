-- contract: approved the CHECK constraints dropped and re-created here only allow MORE values than before (extra line kinds, setting keys, event kinds, a wider share range), so the previous release keeps working and can still be rolled back to
-- Tolls and car parks. Staff record the places where they are collected; a finished trip is charged for each toll its driver passed and each
-- car park its pickup or drop-off is inside. The charge shows on the receipt as its own line and goes to the driver in full (no commission).
CREATE TABLE toll_points (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('toll', 'car_park')),
  location    geography(Point, 4326) NOT NULL,
  radius_m    integer NOT NULL DEFAULT 150 CHECK (radius_m BETWEEN 20 AND 2000),
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX toll_points_location ON toll_points USING gist (location);

ALTER TABLE ride_fares ADD COLUMN toll_kobo bigint NOT NULL DEFAULT 0 CHECK (toll_kobo >= 0);

ALTER TABLE ride_fare_lines DROP CONSTRAINT IF EXISTS ride_fare_lines_kind_check;
ALTER TABLE ride_fare_lines ADD CONSTRAINT ride_fare_lines_kind_check
  CHECK (kind IN ('service', 'distance', 'time', 'waiting', 'stopover', 'surge', 'toll', 'parking', 'tax', 'rounding'));

-- Starting entries are SWITCHED OFF: the coordinates and amounts must be checked on the ground before they are turned on.
INSERT INTO toll_points (name, kind, location, radius_m, amount_kobo, active) VALUES
  ('Lekki toll gate (check before enabling)', 'toll', ST_SetSRID(ST_MakePoint(3.4795, 6.4365), 4326)::geography, 200, 40000, false);
