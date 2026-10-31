-- contract: approved widens the receipt line kinds by one ('stopover'); only adds what is allowed, and the previous release never writes that kind, so a rollback is safe.
--
-- Stopover: the rider stops along the trip to get something. The driver marks it, the rider can say it is not a stopover, and the waiting time (after the first 90 seconds)
-- is paid by the minute at the rate set under Trip Fees. The normal per-minute trip charge pauses for the stop.
--
-- ride_stopovers                       one row per stop: when it began, when it ended, and when the rider said it was not a stopover
-- pricing_versions.stopover_per_minute_kobo   the price per minute of waiting at a stopover (0 until admin sets it: nothing is charged)
-- ride_fares.stopover_s                the minutes of stopover waiting that were charged, with the fare
ALTER TABLE pricing_versions ADD COLUMN IF NOT EXISTS stopover_per_minute_kobo bigint NOT NULL DEFAULT 0 CHECK (stopover_per_minute_kobo >= 0);
ALTER TABLE ride_fares ADD COLUMN IF NOT EXISTS stopover_s integer NOT NULL DEFAULT 0 CHECK (stopover_s >= 0);

ALTER TABLE ride_fare_lines DROP CONSTRAINT IF EXISTS ride_fare_lines_kind_check;
ALTER TABLE ride_fare_lines ADD CONSTRAINT ride_fare_lines_kind_check CHECK (kind IN ('service', 'distance', 'time', 'waiting', 'stopover', 'tax', 'rounding'));

CREATE TABLE IF NOT EXISTS ride_stopovers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id          uuid NOT NULL REFERENCES rides(id),
  started_at       timestamptz NOT NULL DEFAULT now(),
  ended_at         timestamptz,
  rider_said_no_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ride_stopovers_one_open ON ride_stopovers (ride_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS ride_stopovers_ride_idx ON ride_stopovers (ride_id, started_at);
