-- A fingerprint (SHA-256) of every uploaded file, so the same picture sent twice by the same person (a double tap, a retry after a lost answer) is stored
-- once and gives back the same id. Additive only: a new, empty-able column and an index that only covers rows that have a fingerprint, so files uploaded
-- before this migration (which have none) are untouched and the previous release, which does not write the column, keeps working.
ALTER TABLE uploaded_files ADD COLUMN sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX uploaded_files_owner_sha256 ON uploaded_files (owner_id, sha256) WHERE sha256 IS NOT NULL;
