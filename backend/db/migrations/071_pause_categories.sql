-- Ride categories can be paused: the platform then works with one general ride, priced by distance, time, surge and place, and nobody picks a type.
-- The general ride is a built-in type ("system"): it is never shown as a category, and every ride, fare and vehicle can still point at a type.
-- Regular, Comfort and Package are left exactly as they are (switched off) and come back when categories are switched on again.
ALTER TABLE asset_types ADD COLUMN system boolean NOT NULL DEFAULT false;
INSERT INTO asset_types (code, label, active, sort_order, system) VALUES ('general', 'Ride', false, 5, true);

-- One row: are categories paused, and who changed it last.
CREATE TABLE category_pause (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  paused      boolean NOT NULL DEFAULT false,
  changed_by  uuid,
  changed_at  timestamptz
);
INSERT INTO category_pause (id) VALUES (true);
