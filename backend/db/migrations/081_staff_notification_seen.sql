-- When each staff member last opened the notification bell, so "new" is counted per person and survives a reload or a new sign-in.
-- The notifications themselves are not stored here: they are read from the records (a ticket, an SOS, a payout...), so what is open can never
-- disagree with the record and an item resolves itself when the thing it is about is dealt with.
CREATE TABLE staff_notification_seen (
  staff_id uuid PRIMARY KEY,
  seen_at  timestamptz NOT NULL DEFAULT now()
);
