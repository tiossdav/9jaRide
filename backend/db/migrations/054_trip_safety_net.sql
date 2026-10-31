-- The safety net around a trip's time and fare. Additive: two columns on ride_tracking and three new tables.
--
-- ride_tracking.destination_arrived_at  when the driver's GPS first reached the destination (taken from the reading's own time, so an offline batch is right)
-- ride_tracking.trip_gaps               stretches where the phone sent nothing while the car moved: bridged by road at settlement
-- trip_reviews                          what staff may need to look at. Some kinds are only recorded (already resolved), some wait on the Trip Reviews page, a few raise a pop-up
-- trip_safety_checks                    "are you okay?" asked of both phones when the car has not moved for 5 minutes; staff hear only if nobody answers or someone is not okay
-- rider_location_points                 the rider's phone's position every 45 seconds, only while the driver's own phone has stopped reporting
ALTER TABLE ride_tracking ADD COLUMN IF NOT EXISTS destination_arrived_at timestamptz;
ALTER TABLE ride_tracking ADD COLUMN IF NOT EXISTS trip_gaps jsonb NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS trip_reviews (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id      uuid NOT NULL REFERENCES rides(id),
  kind         text NOT NULL CHECK (kind IN ('signal_lost', 'rider_backup', 'both_silent', 'destination_wait', 'end_saved_late', 'gap_bridged', 'no_response', 'not_ok', 'fare_held')),
  detail       jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_by  uuid,
  resolved_at  timestamptz,
  resolution   text
);
CREATE UNIQUE INDEX IF NOT EXISTS trip_reviews_open_key ON trip_reviews (ride_id, kind) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS trip_reviews_open_idx ON trip_reviews (created_at DESC) WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS trip_safety_checks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id        uuid NOT NULL REFERENCES rides(id),
  asked_at       timestamptz NOT NULL DEFAULT now(),
  answered_by    uuid,
  answered_role  text CHECK (answered_role IN ('rider', 'driver')),
  ok             boolean,
  answered_at    timestamptz,
  escalated_at   timestamptz
);
CREATE INDEX IF NOT EXISTS trip_safety_checks_ride_idx ON trip_safety_checks (ride_id, asked_at DESC);

CREATE TABLE IF NOT EXISTS rider_location_points (
  ride_id      uuid NOT NULL REFERENCES rides(id),
  rider_id     uuid NOT NULL REFERENCES users(id),
  recorded_at  timestamptz NOT NULL,
  location     geography(Point, 4326) NOT NULL,
  accuracy_m   real,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, recorded_at)
);
