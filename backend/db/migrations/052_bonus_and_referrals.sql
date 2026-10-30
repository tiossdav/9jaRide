-- Bonuses and referrals. Additive: new tables, one new nullable column, one new ledger account. Nothing existing changes.
--
-- bonus_rules   the two bonuses and their settings, edited by admin (the maintenance amount starts at 0: nothing is awarded until an amount is set)
-- referrals     who brought whom; qualified_at is set when the new person finishes their first trip
-- bonus_awards  one row per award, PENDING until a staff member approves it (approving pays it from platform:bonus_fund) or rejects it
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code text;
CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_key ON users (referral_code) WHERE referral_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS bonus_rules (
  kind          text PRIMARY KEY CHECK (kind IN ('maintenance', 'referral')),
  amount_kobo   bigint NOT NULL DEFAULT 0 CHECK (amount_kobo >= 0),
  threshold_km  integer CHECK (threshold_km IS NULL OR threshold_km > 0),
  active        boolean NOT NULL DEFAULT true,
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO bonus_rules (kind, amount_kobo, threshold_km, active) VALUES ('maintenance', 0, 3500, true), ('referral', 50000, NULL, true) ON CONFLICT (kind) DO NOTHING;

CREATE TABLE IF NOT EXISTS referrals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id        uuid NOT NULL REFERENCES users(id),
  referred_id        uuid NOT NULL UNIQUE REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  qualified_at       timestamptz,
  qualifying_ride_id uuid REFERENCES rides(id),
  CHECK (referrer_id <> referred_id)
);
CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON referrals (referrer_id);

CREATE TABLE IF NOT EXISTS bonus_awards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('maintenance', 'referral')),
  user_id      uuid NOT NULL REFERENCES users(id),
  milestone    integer,                              -- maintenance: 1 for the first 3,500 km, 2 for the next, and so on
  referral_id  uuid REFERENCES referrals(id),        -- referral awards
  amount_kobo  bigint NOT NULL CHECK (amount_kobo > 0),
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'REJECTED')),
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_by   uuid,
  decided_at   timestamptz,
  CHECK ((kind = 'maintenance' AND milestone IS NOT NULL AND referral_id IS NULL) OR (kind = 'referral' AND referral_id IS NOT NULL AND milestone IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bonus_awards_maintenance_key ON bonus_awards (user_id, milestone) WHERE kind = 'maintenance';
CREATE UNIQUE INDEX IF NOT EXISTS bonus_awards_referral_key ON bonus_awards (referral_id, user_id) WHERE kind = 'referral';
CREATE INDEX IF NOT EXISTS bonus_awards_status_idx ON bonus_awards (status, created_at DESC);

-- Where bonuses are paid from. It cannot go below zero: an award can only be approved while it holds enough, and it is topped up outside the apps.
INSERT INTO ledger_accounts (code, kind, allow_negative) VALUES ('platform:bonus_fund', 'bonus', false) ON CONFLICT (code) DO NOTHING;
