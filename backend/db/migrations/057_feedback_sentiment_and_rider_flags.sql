-- Feedback the support team should answer first, and drivers flagging a rider. Additive.
--
-- support_tickets.sentiment / urgent / source   how the person's words and stars read (see sentiment.ts), whether it speaks of harm or danger, and where the ticket came from
-- rider_flags                                   a driver flagging a rider for insult, harassment or confrontation: kept so repeats can be seen
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sentiment text CHECK (sentiment IN ('negative', 'neutral', 'positive'));
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS urgent boolean NOT NULL DEFAULT false;
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'report' CHECK (source IN ('report', 'rating', 'rider_flag'));
CREATE INDEX IF NOT EXISTS support_tickets_attention_idx ON support_tickets (created_at) WHERE status <> 'RESOLVED' AND (urgent OR sentiment = 'negative');

CREATE TABLE IF NOT EXISTS rider_flags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id    uuid NOT NULL REFERENCES rides(id),
  rider_id   uuid NOT NULL REFERENCES users(id),
  driver_id  uuid NOT NULL REFERENCES users(id),
  reason     text NOT NULL CHECK (reason IN ('insult', 'harassment', 'confrontation', 'other')),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, driver_id)
);
CREATE INDEX IF NOT EXISTS rider_flags_rider_idx ON rider_flags (rider_id, created_at DESC);
