-- GPS trails: kept 7 days, longer only for trips that were flagged, had an SOS, or that staff chose to keep; why readings were ignored; trips ended far from the drop-off.
-- Everything here is additive, so an older application image keeps working against this schema (see docs/CI_CD.md, expand/contract).

-- 1. Why a reading was not counted toward a trip's distance, so "22 ignored" can be read: standing still or crawling, a poor fix, a jump, or a repeat.
ALTER TABLE ride_tracking
  ADD COLUMN noise_points      integer NOT NULL DEFAULT 0,
  ADD COLUMN inaccurate_points integer NOT NULL DEFAULT 0,
  ADD COLUMN jump_points       integer NOT NULL DEFAULT 0,
  ADD COLUMN duplicate_points  integer NOT NULL DEFAULT 0;

-- 2. How far from the drop-off the last good reading was when the trip was ended. Null when the trail has nothing to say.
ALTER TABLE trip_distance_checks ADD COLUMN ended_far_m integer;

-- 3. Trails kept past retention. The application role has no access to the archive itself; it reads and writes it only through the functions below.
CREATE TABLE IF NOT EXISTS trip_trail_archive (
  ride_id      uuid NOT NULL REFERENCES rides(id),
  driver_id    uuid NOT NULL REFERENCES users(id),
  recorded_at  timestamptz NOT NULL,
  location     geography(Point, 4326) NOT NULL,
  accuracy_m   real,
  speed_kmh    real,
  reason       text NOT NULL,
  archived_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, recorded_at)
);

-- A trip staff asked to keep, before its trail ages out.
CREATE TABLE trip_trail_holds (
  ride_id  uuid PRIMARY KEY REFERENCES rides(id),
  held_by  uuid NOT NULL REFERENCES staff_users(id),
  reason   text CHECK (reason IS NULL OR length(reason) <= 300),
  held_at  timestamptz NOT NULL DEFAULT now()
);

-- 4. The functions. SECURITY DEFINER: they run with the owner's rights, so the application role never needs more than EXECUTE.

/** Copies one trip's trail into the archive: from when the driver took the booking (30 s of room before) to its last status change (60 s after). Returns how many points. */
CREATE FUNCTION archive_trip_trail(p_ride uuid, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO trip_trail_archive (ride_id, driver_id, recorded_at, location, accuracy_m, speed_kmh, reason)
  SELECT r.id, pt.driver_id, pt.recorded_at, pt.location, pt.accuracy_m, pt.speed_kmh, p_reason
    FROM rides r
    JOIN LATERAL (SELECT COALESCE(min(created_at) FILTER (WHERE to_status = 'DRIVER_ASSIGNED'), min(created_at)) AS t0, max(created_at) AS t1
                    FROM ride_status_history WHERE ride_id = r.id) w ON true
    JOIN driver_location_points pt ON pt.driver_id = r.driver_id AND pt.recorded_at >= w.t0 - interval '30 seconds' AND pt.recorded_at <= w.t1 + interval '60 seconds'
   WHERE r.id = p_ride
  ON CONFLICT (ride_id, recorded_at) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

/**
 * The daily clean-up: keeps the trail of every flagged, SOS or held trip in the archive, then deletes every point older than keep_days. Returns how many were deleted.
 * Refuses less than one day. Every such trip old enough to have points past the line is archived first (a no-op once done), however long the job was off, so a trail
 * worth keeping is never deleted before it is copied.
 */
CREATE FUNCTION retire_location_points(keep_days integer DEFAULT 7) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; gone integer := 0; n integer;
BEGIN
  IF keep_days IS NULL OR keep_days < 1 THEN RAISE EXCEPTION 'keep at least one day of location points'; END IF;
  FOR r IN
    SELECT ri.id,
           CASE WHEN EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = ri.id) THEN 'sos'
                WHEN EXISTS (SELECT 1 FROM trip_trail_holds h WHERE h.ride_id = ri.id) THEN 'held'
                ELSE 'flagged' END AS why
      FROM rides ri
     WHERE ri.driver_id IS NOT NULL
       AND (EXISTS (SELECT 1 FROM trip_distance_checks d WHERE d.ride_id = ri.id AND d.flagged)
            OR EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = ri.id)
            OR EXISTS (SELECT 1 FROM trip_trail_holds h WHERE h.ride_id = ri.id))
       AND EXISTS (SELECT 1 FROM driver_location_points pt WHERE pt.driver_id = ri.driver_id AND pt.recorded_at < now() - make_interval(days => keep_days)
                      AND pt.recorded_at >= ri.created_at - interval '1 hour')
  LOOP
    PERFORM archive_trip_trail(r.id, r.why);
  END LOOP;
  LOOP
    DELETE FROM driver_location_points WHERE ctid IN (SELECT ctid FROM driver_location_points WHERE recorded_at < now() - make_interval(days => keep_days) LIMIT 20000);
    GET DIAGNOSTICS n = ROW_COUNT;
    gone := gone + n;
    EXIT WHEN n = 0;
  END LOOP;
  RETURN gone;
END $$;

/** One archived trail, oldest first, for staff looking at a trip whose live points have been cleared. */
CREATE FUNCTION archived_trip_trail(p_ride uuid)
RETURNS TABLE (recorded_at timestamptz, lat double precision, lng double precision, accuracy_m real, speed_kmh real, reason text)
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public, pg_temp AS $$
  SELECT a.recorded_at, ST_Y(a.location::geometry), ST_X(a.location::geometry), a.accuracy_m, a.speed_kmh, a.reason
    FROM trip_trail_archive a WHERE a.ride_id = p_ride ORDER BY a.recorded_at
$$;

REVOKE ALL ON FUNCTION archive_trip_trail(uuid, text), retire_location_points(integer), archived_trip_trail(uuid) FROM PUBLIC;
