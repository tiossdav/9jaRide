-- The safety net around a trip's time and fare. Additive: two columns on ride_tracking and two new tables.
--
-- ride_tracking.destination_arrived_at  when the driver's GPS first reached the destination (taken from the reading's own time, so an offline batch is right)
-- ride_tracking.idle_s                  seconds the car stood still for longer than 5 minutes away from the destination: not billed
-- trip_reviews                          things staff must look at: a trip whose signal was lost, a car that stopped for 5 minutes, a driver stuck at the destination, a fare held
-- rider_location_points                 the rider's phone's position every 45 seconds, only while the driver's own phone has stopped reporting
ALTER TABLE ride_tracking ADD COLUMN IF NOT EXISTS destination_arrived_at timestamptz;
ALTER TABLE ride_tracking ADD COLUMN IF NOT EXISTS idle_s integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS trip_reviews (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id      uuid NOT NULL REFERENCES rides(id),
  kind         text NOT NULL CHECK (kind IN ('signal_lost', 'rider_backup', 'both_silent', 'no_movement', 'destination_wait', 'end_saved_late', 'priced_at_quote', 'fare_held')),
  detail       jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_by  uuid,
  resolved_at  timestamptz,
  resolution   text
);
CREATE UNIQUE INDEX IF NOT EXISTS trip_reviews_open_key ON trip_reviews (ride_id, kind) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS trip_reviews_open_idx ON trip_reviews (created_at DESC) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS rider_location_points (
  ride_id      uuid NOT NULL REFERENCES rides(id),
  rider_id     uuid NOT NULL REFERENCES users(id),
  recorded_at  timestamptz NOT NULL,
  location     geography(Point, 4326) NOT NULL,
  accuracy_m   real,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, recorded_at)
);
