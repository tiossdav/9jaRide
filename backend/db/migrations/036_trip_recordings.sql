-- Trip audio, kept for security investigations.
-- The audio itself is NOT in the database: it is an encrypted file in private storage (storage_key names it). The database holds who, which
-- trip, when, how big, and where it stands.

-- A driver's acknowledgement of the recording notice. One row per driver; the version says which wording they agreed to, so when the wording
-- changes everyone is asked again.
CREATE TABLE driver_recording_consents (
  driver_id    uuid PRIMARY KEY REFERENCES users(id),
  version      text NOT NULL,
  accepted_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trip_recordings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id       uuid NOT NULL REFERENCES rides(id),
  driver_id     uuid NOT NULL REFERENCES users(id),
  rider_id      uuid NOT NULL REFERENCES users(id),
  segment_no    integer NOT NULL CHECK (segment_no >= 0),    -- a long trip is recorded in pieces so a lost piece is only a piece
  started_at    timestamptz NOT NULL,
  ended_at      timestamptz NOT NULL,
  duration_s    integer NOT NULL CHECK (duration_s >= 0),
  size_bytes    bigint NOT NULL CHECK (size_bytes > 0),       -- of the original audio
  sha256        text NOT NULL,                                -- of the original audio, to show it has not been changed
  storage_key   text NOT NULL UNIQUE,
  status        text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'DELETED')),
  incident_ref  text,                                         -- a reported incident this belongs to; while set, retention does not delete it
  consent_version text NOT NULL,                              -- the notice wording the driver had agreed to when it was recorded
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  deleted_at    timestamptz,
  UNIQUE (ride_id, segment_no),                               -- a retried upload cannot create a second copy
  CHECK (ended_at >= started_at)
);
CREATE INDEX trip_recordings_ride ON trip_recordings (ride_id);
CREATE INDEX trip_recordings_driver ON trip_recordings (driver_id, started_at DESC);
CREATE INDEX trip_recordings_rider ON trip_recordings (rider_id, started_at DESC);
CREATE INDEX trip_recordings_expiry ON trip_recordings (expires_at) WHERE status = 'AVAILABLE' AND incident_ref IS NULL;
