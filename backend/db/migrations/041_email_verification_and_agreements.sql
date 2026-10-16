-- Two additions to driver onboarding. Everything here is additive (no existing column or row changes meaning), so an older application
-- image keeps working against this schema (see docs/CI_CD.md, expand/contract).
--
-- 1. The driver's email address is verified by a one-time code BEFORE the application can be sent. A code belongs to one account and one
--    address, works once, expires, and allows a few wrong guesses. Only a hash of it is kept. "verified_emails" says which address an
--    account has proved it owns; changing the address leaves the old proof behind, and the application is only accepted for the address
--    that was proved.
-- 2. The vehicle agreement the driver accepted while applying (fully paid confirmation, payment-in-progress share, or the business
--    vehicle's terms), kept as the exact terms they saw, with when they accepted and who on our side confirmed them.

CREATE TABLE email_verifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  email       text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  code_hash   text NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX email_verifications_user_idx ON email_verifications (user_id, created_at DESC);
CREATE INDEX email_verifications_ip_idx ON email_verifications (ip, created_at DESC) WHERE ip IS NOT NULL;

CREATE TABLE verified_emails (
  user_id     uuid PRIMARY KEY REFERENCES users(id),
  email       text NOT NULL CHECK (email = lower(email)),
  verified_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE driver_applications
  ADD COLUMN email_verified_at       timestamptz,
  ADD COLUMN agreement               jsonb,
  ADD COLUMN agreement_accepted_at   timestamptz,
  ADD COLUMN agreement_confirmed_at  timestamptz,
  ADD COLUMN agreement_confirmed_by  uuid;
