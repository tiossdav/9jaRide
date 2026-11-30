-- What has been told to Google Fleet Engine about each ride, so the sync can pick up where it left off and never repeat itself. One row per ride that has had a
-- driver. trip_id is the id the trip has in Fleet Engine (the ride's id; a second driver on the same ride gets "<ride id>-2", because a cancelled trip cannot be reused),
-- synced_status is the Fleet Engine status last applied to it, and a failure is retried later with a growing wait (attempts, next_try_at).
CREATE TABLE fleet_engine_sync (
  ride_id        uuid PRIMARY KEY REFERENCES rides(id),
  trip_id        text NOT NULL,
  synced_status  text NOT NULL,
  attempts       integer NOT NULL DEFAULT 0,
  last_error     text,
  next_try_at    timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fleet_engine_sync_open ON fleet_engine_sync (next_try_at) WHERE synced_status NOT IN ('COMPLETE', 'CANCELED');
