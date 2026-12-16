-- Riders and drivers may add a password (and later phone biometrics, which unlock the phone's own stored sign-in and never reach the server) after
-- their first successful code sign-in. The code stays the way to recover an account and to sign in on a phone the account has not used before.
ALTER TABLE users
  ADD COLUMN password_hash   text,
  ADD COLUMN password_set_at timestamptz,
  ADD COLUMN failed_logins   integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_until    timestamptz;

-- What a signed-in phone looks like to the account owner: a name they can recognise, when it was last used, and from where. device_id is whatever the app
-- sends; it is only a label used to recognise a phone the account has already signed in on with a code. It is never proof of who is calling.
-- trusted: this phone has passed a code check, so a password alone is enough there; it is withdrawn when the person signs that phone (or all phones) out.
ALTER TABLE auth_sessions
  ADD COLUMN device_id    text,
  ADD COLUMN device_name  text,
  ADD COLUMN user_agent   text,
  ADD COLUMN ip           text,
  ADD COLUMN trusted      boolean NOT NULL DEFAULT false,
  ADD COLUMN last_used_at timestamptz;
CREATE INDEX auth_sessions_device ON auth_sessions (subject_id, device_id) WHERE device_id IS NOT NULL;
