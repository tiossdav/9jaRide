-- Messages shown to a person inside the app (the Inbox): the welcome message now, other notices later. One row per message.
-- (user_id, dedupe_key) is unique, so a message that must only ever be sent once (the welcome) cannot be created twice, whatever retries,
-- double taps or later sign-ins happen.
CREATE TABLE user_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  dedupe_key  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE UNIQUE INDEX user_messages_once ON user_messages (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX user_messages_user ON user_messages (user_id, created_at DESC);
