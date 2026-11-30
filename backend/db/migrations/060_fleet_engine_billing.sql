-- Whether a finished ride has been reported to Google as a billable trip. Google's mobility billing is per successfully completed trip, so each ride must be
-- reported once, and only once, after Fleet Engine has the trip as COMPLETE. billed_at is set when Google accepted it; a failure is retried later with a growing wait.
ALTER TABLE fleet_engine_sync
  ADD COLUMN billed_at     timestamptz,
  ADD COLUMN bill_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN bill_error    text,
  ADD COLUMN bill_next_at  timestamptz NOT NULL DEFAULT now();
CREATE INDEX fleet_engine_sync_unbilled ON fleet_engine_sync (bill_next_at) WHERE synced_status = 'COMPLETE' AND billed_at IS NULL;
