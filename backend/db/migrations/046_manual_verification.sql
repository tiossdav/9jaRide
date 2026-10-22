-- Manual NIN and driver's licence verification by an administrator (QoreID). One result per document on the application: {status, hash, reason, reference, checkedAt}.
-- `hash` is a digest of the details the check used (the number, the name, the date of birth, and for the licence its expiry); a result counts only while the
-- application still has those exact details, so a changed number, name or date asks for a new check, and changing one document never touches the other's result.
-- Additive only (two nullable columns), so the previous release keeps working and can still be rolled back to.
ALTER TABLE driver_applications ADD COLUMN IF NOT EXISTS nin_verification jsonb;
ALTER TABLE driver_applications ADD COLUMN IF NOT EXISTS licence_verification jsonb;
