-- The two places a driver can ask for orders near, other than where their phone is: "Heading out" (leaving home) and "Heading home" (on the way back).
-- Only the saved places live here; which one is switched on is held in Valkey and ends when the driver goes offline.
-- Additive, so an older application image keeps working against this schema (see docs/CI_CD.md, expand/contract).
CREATE TABLE IF NOT EXISTS driver_heading_spots (
  driver_id  uuid NOT NULL REFERENCES users(id),
  kind       text NOT NULL CHECK (kind IN ('out', 'home')),
  label      text NOT NULL CHECK (length(label) BETWEEN 1 AND 160),
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, kind)
);
