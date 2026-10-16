-- contract: approved the old table is renamed, but a same-named partitioned table with identical columns replaces it at once; older application versions are unaffected
-- PROPOSED, not yet in db/migrations (the runner does not read this folder). See docs/DB_MIGRATION_LOCATION_POINTS.md.
--
-- driver_location_points grows for ever: the index "for retention deletes" exists, but nothing deletes. This turns the table
-- into one partition per month so old months can be dropped instantly (no DELETE, no table bloat), and keeps the trail of any
-- trip that was flagged or had an SOS in a small archive table before its month is dropped.
--
-- Nothing in the application changes: the table keeps its name and columns, the primary key stays (driver_id, recorded_at),
-- so INSERT ... ON CONFLICT (driver_id, recorded_at) and every SELECT work as before. An older app version works unchanged
-- against the new table, which is what makes an image rollback safe (expand step; the legacy copy is dropped by 041 later).

-- ---------------------------------------------------------------- 1. move the old table out of the way
ALTER TABLE driver_location_points RENAME TO driver_location_points_legacy;
ALTER TABLE driver_location_points_legacy RENAME CONSTRAINT driver_location_points_pkey TO driver_location_points_legacy_pkey;  -- also renames its index
ALTER TABLE driver_location_points_legacy RENAME CONSTRAINT driver_location_points_driver_id_fkey TO driver_location_points_legacy_driver_id_fkey;
ALTER INDEX driver_location_points_received RENAME TO driver_location_points_legacy_received;

-- ---------------------------------------------------------------- 2. the partitioned table: same columns, key, foreign key and index
CREATE TABLE driver_location_points (
  driver_id    uuid NOT NULL REFERENCES users(id),
  recorded_at  timestamptz NOT NULL,
  location     geography(Point, 4326) NOT NULL,
  accuracy_m   real,
  speed_kmh    real,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, recorded_at)          -- must contain the partition key; it does
) PARTITION BY RANGE (recorded_at);
CREATE INDEX driver_location_points_received ON driver_location_points (received_at);

-- A point with a date outside every monthly partition lands here instead of failing the driver's upload.
CREATE TABLE driver_location_points_default PARTITION OF driver_location_points DEFAULT;

-- ---------------------------------------------------------------- 3. trails kept past retention
-- Only trips that were flagged by the distance check or had an SOS. Small by nature, never partitioned or purged here.
CREATE TABLE IF NOT EXISTS trip_trail_archive (
  ride_id      uuid NOT NULL REFERENCES rides(id),
  driver_id    uuid NOT NULL REFERENCES users(id),
  recorded_at  timestamptz NOT NULL,
  location     geography(Point, 4326) NOT NULL,
  accuracy_m   real,
  speed_kmh    real,
  archived_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ride_id, recorded_at)
);

-- ---------------------------------------------------------------- 4. maintenance functions
-- SECURITY DEFINER: they run with the table owner's rights, so the application role never needs CREATE or DROP on anything.
-- search_path is pinned so a caller cannot make them resolve a name to something else.

/** Makes sure every month from this one to `months_ahead` months away has a partition. Safe to call as often as you like. */
CREATE FUNCTION ensure_location_partitions(months_ahead integer DEFAULT 3) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  m date;
  lo timestamptz;
  hi timestamptz;
  part text;
  made integer := 0;
BEGIN
  IF months_ahead < 1 OR months_ahead > 24 THEN RAISE EXCEPTION 'months_ahead must be between 1 and 24'; END IF;
  FOR m IN SELECT generate_series(date_trunc('month', now() AT TIME ZONE 'UTC')::date, (date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => months_ahead))::date, interval '1 month')::date LOOP
    part := 'driver_location_points_p' || to_char(m, 'YYYYMM');
    CONTINUE WHEN to_regclass(format('public.%I', part)) IS NOT NULL;
    lo := m::timestamp AT TIME ZONE 'UTC';
    hi := (m + interval '1 month')::timestamp AT TIME ZONE 'UTC';
    IF EXISTS (SELECT 1 FROM driver_location_points_default WHERE recorded_at >= lo AND recorded_at < hi) THEN
      -- points for this month already landed in the default partition: move them, then attach (CREATE ... PARTITION OF would refuse)
      EXECUTE format('CREATE TABLE %I (LIKE driver_location_points INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', part);
      EXECUTE format('WITH moved AS (DELETE FROM driver_location_points_default WHERE recorded_at >= %L AND recorded_at < %L RETURNING *) INSERT INTO %I SELECT * FROM moved', lo, hi, part);
      EXECUTE format('ALTER TABLE driver_location_points ATTACH PARTITION %I FOR VALUES FROM (%L) TO (%L)', part, lo, hi);
    ELSE
      EXECUTE format('CREATE TABLE %I PARTITION OF driver_location_points FOR VALUES FROM (%L) TO (%L)', part, lo, hi);
    END IF;
    made := made + 1;
  END LOOP;
  RETURN made;
END $$;

/**
 * Drops every monthly partition that ended more than `keep_days` days ago. Before a month goes, the trail of any ride that was
 * flagged by the distance check or had an SOS is copied into trip_trail_archive. Refuses less than 30 days. Returns how many
 * partitions were dropped.
 */
CREATE FUNCTION retire_location_partitions(keep_days integer DEFAULT 90) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  p record;
  upper_bound timestamptz;
  dropped integer := 0;
BEGIN
  IF keep_days < 30 THEN RAISE EXCEPTION 'keep_days must be at least 30'; END IF;
  FOR p IN
    SELECT c.relname AS name, substring(pg_get_expr(c.relpartbound, c.oid) FROM 'TO \(''([^'']+)''\)')::timestamptz AS hi
      FROM pg_inherits i
      JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class parent ON parent.oid = i.inhparent
     WHERE parent.relname = 'driver_location_points' AND c.relname ~ '^driver_location_points_p[0-9]{6}$'
     ORDER BY c.relname
  LOOP
    upper_bound := p.hi;
    CONTINUE WHEN upper_bound IS NULL OR upper_bound > now() - make_interval(days => keep_days);
    -- a trip's window: from its first status change to its last, 60 s of slack after (the distance check uses the same slack)
    EXECUTE format($q$
      INSERT INTO trip_trail_archive (ride_id, driver_id, recorded_at, location, accuracy_m, speed_kmh)
      SELECT r.id, pt.driver_id, pt.recorded_at, pt.location, pt.accuracy_m, pt.speed_kmh
        FROM %I pt
        JOIN rides r ON r.driver_id = pt.driver_id
        JOIN LATERAL (SELECT min(created_at) AS t0, max(created_at) AS t1 FROM ride_status_history WHERE ride_id = r.id) w ON true
       WHERE pt.recorded_at >= w.t0 - interval '30 seconds' AND pt.recorded_at <= w.t1 + interval '60 seconds'
         AND (EXISTS (SELECT 1 FROM trip_distance_checks d WHERE d.ride_id = r.id AND d.flagged)
              OR EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = r.id))
      ON CONFLICT (ride_id, recorded_at) DO NOTHING$q$, p.name);
    EXECUTE format('ALTER TABLE driver_location_points DETACH PARTITION %I', p.name);
    EXECUTE format('DROP TABLE %I', p.name);
    dropped := dropped + 1;
  END LOOP;
  RETURN dropped;
END $$;

-- Only the table owner may call them by default; the application role is granted EXECUTE explicitly in db/roles/02_app_grants.sql.
REVOKE ALL ON FUNCTION ensure_location_partitions(integer), retire_location_partitions(integer) FROM PUBLIC;

-- ---------------------------------------------------------------- 5. partitions for the data that exists, plus the months ahead
DO $$
DECLARE first_month date; m date;
BEGIN
  SELECT date_trunc('month', min(recorded_at) AT TIME ZONE 'UTC')::date INTO first_month FROM driver_location_points_legacy;
  IF first_month IS NOT NULL THEN
    FOR m IN SELECT generate_series(first_month, date_trunc('month', now() AT TIME ZONE 'UTC')::date, interval '1 month')::date LOOP
      EXECUTE format('CREATE TABLE %I PARTITION OF driver_location_points FOR VALUES FROM (%L) TO (%L)',
        'driver_location_points_p' || to_char(m, 'YYYYMM'),
        m::timestamp AT TIME ZONE 'UTC', (m + interval '1 month')::timestamp AT TIME ZONE 'UTC');
    END LOOP;
  END IF;
END $$;
SELECT ensure_location_partitions(3);

-- ---------------------------------------------------------------- 6. copy the data, then prove nothing was lost
INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m, speed_kmh, received_at)
SELECT driver_id, recorded_at, location, accuracy_m, speed_kmh, received_at FROM driver_location_points_legacy;

DO $$
DECLARE a bigint; b bigint;
BEGIN
  SELECT count(*) INTO a FROM driver_location_points_legacy;
  SELECT count(*) INTO b FROM driver_location_points;
  IF a <> b THEN RAISE EXCEPTION 'location points copy mismatch: % in the old table, % in the new one', a, b; END IF;
END $$;
-- Any error above rolls the whole migration back (the runner wraps each file in one transaction): the old table is untouched.
-- The legacy table stays until 044_drop_legacy_location_points.sql, applied only after a release has run cleanly on the new one.
