-- Trip audio kept in the database, for a host with no disk that survives a restart (the staging service). Only used when RECORDINGS_STORAGE=db;
-- everywhere else recordings stay in encrypted files. What is stored here is ALREADY encrypted (AES-256-GCM, the key is on the server, not in the database).
CREATE TABLE recording_blobs (
  storage_key text PRIMARY KEY,
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
