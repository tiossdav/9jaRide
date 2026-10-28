-- When a driver first went online in the app. The admin portal separates drivers who are approved but have never gone online from the active ones, who have.
-- Additive, so an older application image keeps working against this schema (see docs/CI_CD.md, expand/contract).
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_online_at timestamptz;

-- Drivers who have already taken or been offered a ride clearly went online before; their first ride is the best record there is.
UPDATE users u SET first_online_at = x.first_at
  FROM (SELECT driver_id, min(created_at) AS first_at FROM (
          SELECT driver_id, created_at FROM rides WHERE driver_id IS NOT NULL
          UNION ALL SELECT driver_id, offered_at FROM ride_offers) s GROUP BY driver_id) x
 WHERE u.id = x.driver_id AND u.role = 'driver' AND u.first_online_at IS NULL;
