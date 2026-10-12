-- Email for riders and drivers (optional: asked at sign-up, and drivers also give one in their application), and a record of every text and
-- email the server tried to send for an in-app message, so a message is never sent twice on the same channel and a failure is visible.

ALTER TABLE users ADD COLUMN email text CHECK (email IS NULL OR (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254));

CREATE TABLE message_deliveries (
  message_id    uuid NOT NULL REFERENCES user_messages(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('sms', 'email')),
  status        text NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  attempts      integer NOT NULL DEFAULT 0,
  detail        text,                                  -- why it failed, in words: never a key, a password or the message itself
  attempted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, channel)                    -- one row per message per channel: the second attempt to START a send finds the row and stops
);
CREATE INDEX message_deliveries_retry ON message_deliveries (attempted_at) WHERE status = 'FAILED';
