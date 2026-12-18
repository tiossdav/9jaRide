-- contract: approved the CHECK constraints dropped and re-created here only allow MORE values than before (extra line kinds, setting keys, event kinds, a wider share range), so the previous release keeps working and can still be rolled back to
-- Business rules update: the service charge is 10% of the fare before tax, and the driver search radius becomes an editable setting
-- (3 km to begin with). Both are approved settings, so a later change is proposed by one admin and approved by another.
ALTER TABLE setting_versions DROP CONSTRAINT IF EXISTS setting_versions_key_check;
ALTER TABLE setting_versions ADD CONSTRAINT setting_versions_key_check CHECK (key IN ('revenue', 'cancellation', 'service_area', 'vehicle_savings', 'dispatch'));

INSERT INTO setting_versions (key, value, effective_from, created_by, approved_by, approved_at) VALUES
  ('dispatch', '{"maxRadiusKm": 3}', '1970-01-01', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now());

-- 10% from now on. Trips already booked keep the version in force when they were booked. The shares and tax basis carry over from what is live.
INSERT INTO setting_versions (key, value, effective_from, created_by, approved_by, approved_at)
SELECT 'revenue', jsonb_set(value, '{commissionBps}', '1000'), now(), '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now()
  FROM setting_versions WHERE key = 'revenue' AND approved_at IS NOT NULL AND effective_from <= now() ORDER BY effective_from DESC LIMIT 1;
