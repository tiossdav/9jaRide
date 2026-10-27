-- Riders rate drivers; drivers do not rate riders and riders carry no rating. Nothing new may be written in the driver-to-rider direction.
-- NOT VALID: the rows already there are history and stay (the table is append-only); the check applies to every new row.
ALTER TABLE ride_ratings ADD CONSTRAINT ride_ratings_riders_rate_drivers CHECK (direction = 'rider_to_driver') NOT VALID;
