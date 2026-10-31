-- Where the money for a bonus top-up comes from, chosen by admin. Additive: one single-row table.
-- Until a source is chosen it is platform:cash, as before. Staff can add a named source account (for example a bank account the bonus money is held in); it is an
-- outside account in the ledger, so it goes negative as it funds the bonus account.
CREATE TABLE IF NOT EXISTS bonus_settings (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  source_account text NOT NULL DEFAULT 'platform:cash',
  updated_by     uuid,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
INSERT INTO bonus_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
