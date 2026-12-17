-- A team member who forgot their password asks for a one-time link by email. Only a fingerprint (sha256) of the link's secret is stored, never the secret itself,
-- so nobody who can read this table can use a link. A link works once and for 30 minutes.
CREATE TABLE staff_password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    uuid NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_password_resets_staff ON staff_password_resets (staff_id, created_at DESC);
