-- Outside checks of a driver's identity documents (today: the driver's licence, through QoreID). One row per driver and number, so the same number is
-- never looked up twice for the same driver (each answer of 200 or 404 is billed). The provider keeps its record for only 24 hours, so what we need later
-- is kept here: the verdict, whether the names matched, and two facts from the record (expiry date and date of birth) so those can be compared later
-- without paying for another lookup. The number itself is not stored here, only a keyed hash and its last four characters. No photo, no address.
-- Additive only (a new table), so an older application image is unaffected.
CREATE TABLE identity_checks (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id          uuid        NOT NULL REFERENCES users(id),
  kind               text        NOT NULL CHECK (kind IN ('drivers_licence')),
  number_hash        text        NOT NULL,
  number_last4       text        NOT NULL,
  -- the number itself, kept ONLY while a check is waiting to be asked again (the background retry needs it); removed the moment the check settles
  pending_number     text,
  -- pending: not answered yet (asked again later); verified: found in the official record; not_found: the provider says no such record;
  -- error: could not be completed (gave up after several tries, or the provider rejected the request); staff can ask again
  status             text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'not_found', 'error')),
  name_match         text        CHECK (name_match IN ('match', 'partial', 'mismatch')),
  record_expiry      date,
  record_dob         date,
  provider           text        NOT NULL,
  provider_reference text,
  attempts           integer     NOT NULL DEFAULT 0,
  next_attempt_at    timestamptz,
  billed             boolean     NOT NULL DEFAULT false,
  last_note          text,
  checked_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (driver_id, kind, number_hash)
);
CREATE INDEX identity_checks_due ON identity_checks (next_attempt_at) WHERE status = 'pending';
CREATE INDEX identity_checks_spend ON identity_checks (created_at) WHERE billed;
CREATE INDEX identity_checks_driver_day ON identity_checks (driver_id, created_at);
