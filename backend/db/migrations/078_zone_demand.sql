-- What each pricing zone looked like, every few minutes: ride requests, requests nobody took, and drivers free inside it. This is only a record
-- and a recommendation for staff to read. It never changes a price: a zone's fare is still what a second admin approved.
CREATE TABLE zone_demand_snapshots (
  id              bigserial PRIMARY KEY,
  zone_id         uuid NOT NULL REFERENCES pricing_zones(id) ON DELETE CASCADE,
  taken_at        timestamptz NOT NULL DEFAULT now(),
  window_minutes  integer NOT NULL,
  requests        integer NOT NULL CHECK (requests >= 0),
  unmet           integer NOT NULL CHECK (unmet >= 0),
  drivers_free    integer NOT NULL CHECK (drivers_free >= 0),
  recommended_bps integer CHECK (recommended_bps IS NULL OR recommended_bps BETWEEN 10000 AND 30000)
);
CREATE INDEX zone_demand_snapshots_zone_time ON zone_demand_snapshots (zone_id, taken_at DESC);
