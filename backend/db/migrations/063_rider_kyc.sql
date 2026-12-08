-- Light rider identity details: a home address the rider chooses to give, and when they agreed to it being kept. No ID document and no provider call.
-- Whether the app asks for it at all is a switch (RIDER_KYC, off unless set), and nobody is ever blocked from booking because of it. A rider can withdraw it,
-- which deletes the row. Staff reads of it are written to the audit trail.
CREATE TABLE rider_kyc (
  user_id      uuid PRIMARY KEY REFERENCES users(id),
  home_address text NOT NULL CHECK (length(home_address) BETWEEN 10 AND 300),
  consented_at timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
