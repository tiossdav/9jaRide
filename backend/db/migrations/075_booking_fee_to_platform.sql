-- The booking fee belongs to the platform: it comes off the fare before the service charge and the driver's share are worked out
-- (e.g. fare before tax ₦4,940, booking fee ₦1,000, service charge 10% of ₦3,940 = ₦394, driver's share ₦3,546).
-- Trips already settled keep booking_kobo = 0, so their stored breakdown does not change.
ALTER TABLE ride_fares ADD COLUMN booking_kobo bigint NOT NULL DEFAULT 0 CHECK (booking_kobo >= 0);
INSERT INTO ledger_accounts (code, kind, allow_negative) VALUES ('platform:booking_fee', 'platform', true) ON CONFLICT (code) DO NOTHING;
