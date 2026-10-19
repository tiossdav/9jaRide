-- Work-in-progress copies of the driver application form, so a driver can leave and carry on from another tab or device. Separate from the
-- application itself: nothing here is reviewed, and a draft is deleted when the application is submitted. Additive only (a new table), so an older
-- application image is unaffected.
CREATE TABLE application_drafts (
  user_id      uuid        NOT NULL REFERENCES users(id),
  form_key     text        NOT NULL DEFAULT 'driver_application',
  data         jsonb       NOT NULL,
  step         smallint    NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 9),
  version      integer     NOT NULL CHECK (version >= 1),
  last_save_id uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (user_id, form_key)
);
CREATE INDEX application_drafts_expiry ON application_drafts (expires_at);
