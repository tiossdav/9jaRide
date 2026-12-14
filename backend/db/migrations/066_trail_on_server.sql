-- GPS trails can be kept in a database on the application server (TRAIL_DATABASE_URL). The archive of trails worth keeping (flagged, SOS, held) stays here,
-- and the application role still has no direct access to it: this function adds points to one trip's archive and can never change one already there.
-- Additive: an older application image never calls it.
CREATE OR REPLACE FUNCTION archive_trail_points(p_ride uuid, p_reason text, p_points jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO trip_trail_archive (ride_id, driver_id, recorded_at, location, accuracy_m, speed_kmh, reason)
  SELECT r.id, r.driver_id, p.t, ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326)::geography, p.a, p.s, p_reason
    FROM rides r, jsonb_to_recordset(p_points) AS p(t timestamptz, lat double precision, lng double precision, a real, s real)
   WHERE r.id = p_ride AND r.driver_id IS NOT NULL
  ON CONFLICT (ride_id, recorded_at) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION archive_trail_points(uuid, text, jsonb) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'jaride_app') THEN GRANT EXECUTE ON FUNCTION archive_trail_points(uuid, text, jsonb) TO jaride_app; END IF;
END $$;
