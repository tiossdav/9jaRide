-- Things worth a person's look: repeated wrong passwords, a team member trying routes they may not use, one account signing in from many phones in a day,
-- code or search abuse. Each row says what rule fired, how serious it is, and what the system did about it (allowed it, asked for a code, slowed the person
-- down, or only flagged it). It is a pointer for a human, never a ruling: nothing here bans anyone. Kept for 180 days (see SecurityEventsService.purgeOld).
-- details never holds a password, code, token, full phone number or message text.
CREATE TABLE security_events (
  id           bigserial PRIMARY KEY,
  kind         text NOT NULL,
  severity     text NOT NULL CHECK (severity IN ('info', 'warn', 'high')),
  response     text NOT NULL CHECK (response IN ('allow', 'challenge', 'throttle', 'flag')),
  subject_kind text NOT NULL CHECK (subject_kind IN ('user', 'staff', 'ip', 'phone')),
  subject_id   text NOT NULL,
  ip           text,
  details      jsonb NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_by  uuid,
  reviewed_at  timestamptz,
  review_note  text
);
CREATE INDEX security_events_open ON security_events (created_at DESC) WHERE reviewed_at IS NULL;
CREATE INDEX security_events_subject ON security_events (subject_kind, subject_id, created_at DESC);
CREATE INDEX security_events_kind ON security_events (kind, created_at DESC);
