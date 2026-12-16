-- Surge areas set by staff: a circle on the map, the days and hours it applies, and what it multiplies the fare by. No zones, no change to any price.
CREATE TABLE surge_zones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  centre         geography(Point, 4326) NOT NULL,
  radius_m       integer NOT NULL CHECK (radius_m BETWEEN 100 AND 20000),
  applies_to     text NOT NULL CHECK (applies_to IN ('pickup', 'dropoff', 'either')),
  multiplier_bps integer NOT NULL CHECK (multiplier_bps > 10000 AND multiplier_bps <= 30000),
  days           smallint[] NOT NULL CHECK (days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(days) > 0),  -- 1 = Monday
  start_minute   integer NOT NULL DEFAULT 0 CHECK (start_minute BETWEEN 0 AND 1439),   -- minutes after midnight, Lagos time
  end_minute     integer NOT NULL DEFAULT 1440 CHECK (end_minute BETWEEN 1 AND 1440),  -- before start_minute = runs past midnight
  active         boolean NOT NULL DEFAULT true,
  created_by     uuid NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (start_minute <> end_minute)
);

-- The surge a price was quoted with is kept on the quote, so a zone changed later never alters a trip already priced.
ALTER TABLE fare_quotes ADD COLUMN surge_bps integer NOT NULL DEFAULT 10000 CHECK (surge_bps BETWEEN 10000 AND 30000);
ALTER TABLE fare_quotes ADD COLUMN surge_name text;
