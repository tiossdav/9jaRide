-- The help chat in the rider and driver apps: what the person typed and what the bot answered, kept only so the conversation can be shown back to them and
-- passed to a human on request. 90 days, then deleted (SupportChatService.purgeOld). No AI provider sees any of it: answers come from approved help text.
CREATE TABLE support_chat_messages (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id),
  sender     text NOT NULL CHECK (sender IN ('user', 'bot')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 1500),
  article    text,
  intent     text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_chat_user ON support_chat_messages (user_id, id DESC);
CREATE INDEX support_chat_age ON support_chat_messages (created_at);
