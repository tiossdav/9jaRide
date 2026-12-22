-- Pricing zones: an area drawn as a shape on the map, with the days and hours it applies and what it multiplies the fare by. They replace Surge Areas
-- (circles). A zone can only go live after a SECOND person approves it, and any change to a zone puts it back to draft, so a live zone is always one that
-- two people looked at. Nothing here changes any price until a zone is approved.
CREATE TABLE pricing_zones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  centre         geography(Point, 4326) NOT NULL,
  boundary       geography(Polygon, 4326) NOT NULL CHECK (ST_IsValid(boundary::geometry)),
  applies_to     text NOT NULL DEFAULT 'either' CHECK (applies_to IN ('pickup', 'dropoff', 'either')),
  multiplier_bps integer NOT NULL CHECK (multiplier_bps > 10000 AND multiplier_bps <= 30000),
  days           smallint[] NOT NULL CHECK (days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(days) > 0),  -- 1 = Monday
  start_minute   integer NOT NULL DEFAULT 0 CHECK (start_minute BETWEEN 0 AND 1439),   -- minutes after midnight, Lagos time
  end_minute     integer NOT NULL DEFAULT 1440 CHECK (end_minute BETWEEN 1 AND 1440),  -- before start_minute = runs past midnight
  state          text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'pending', 'live', 'off')),
  note           text,
  legacy         boolean NOT NULL DEFAULT false,  -- moved over from the old Surge Areas, already live before two-person approval existed
  created_by     uuid,
  proposed_by    uuid,
  approved_by    uuid,
  approved_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (start_minute <> end_minute),
  CHECK (state <> 'pending' OR proposed_by IS NOT NULL),
  CHECK (state <> 'live' OR legacy OR (proposed_by IS NOT NULL AND approved_by IS NOT NULL AND approved_by <> proposed_by))
);
CREATE INDEX pricing_zones_boundary ON pricing_zones USING gist (boundary);

-- Surge Areas already set keep working as they were (same place, days, hours and fare), as zones marked "moved over".
INSERT INTO pricing_zones (name, centre, boundary, applies_to, multiplier_bps, days, start_minute, end_minute, state, note, legacy, created_by)
SELECT name, centre, ST_Buffer(centre, radius_m, 'quad_segs=16')::geography, applies_to, multiplier_bps, days, start_minute, end_minute,
       CASE WHEN active THEN 'live' ELSE 'off' END, 'Moved over from Surge Areas', true, created_by
  FROM surge_zones;

-- The six starting zones are DRAFTS: the shapes are first drafts round the points the owner gave, and the fare and hours are placeholders.
-- Staff check the shape on the map, set the real figures, and a second person approves, before any of them touches a price.
INSERT INTO pricing_zones (name, centre, boundary, applies_to, multiplier_bps, days, start_minute, end_minute, state, note)
SELECT v.name, c.g, ST_Buffer(c.g, v.radius_m, 'quad_segs=16')::geography, 'either', 12000, ARRAY[1,2,3,4,5]::smallint[], 960, 1200, 'draft', v.note
  FROM (VALUES
    ('Lekki Phase 1',    6.4419,  3.4757, 1500, 'Point is an estimate: the point first sent was 1.2 km from Lekki. Check it on the map.'),
    ('Victoria Island',  6.43003, 3.42599, 1500, 'Point matches OpenStreetMap.'),
    ('Ikeja',            6.57762, 3.35163, 1500, 'Point is in Ikeja GRA, about 2.3 km from the town centre. Check it on the map.'),
    ('Yaba',             6.5095,  3.3770, 1200, 'Point sits inside the spread of public sources.'),
    ('Surulere',         6.4960,  3.3540, 1200, 'Point sits inside the spread of public sources.'),
    ('Ajah',             6.4698,  3.5852, 1500, 'Only one public source: check it on the map.')
  ) AS v(name, lat, lng, radius_m, note)
  CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_MakePoint(v.lng, v.lat), 4326)::geography AS g) c
 WHERE NOT EXISTS (SELECT 1 FROM pricing_zones z WHERE z.name = v.name);
