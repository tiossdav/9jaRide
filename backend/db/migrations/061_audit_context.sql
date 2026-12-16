-- The staff audit trail gets the context a reviewer needs: the role the person had at that moment, the browser or app they used, the request's id (so one
-- action's rows can be tied together), the record it touched, a plain outcome word, and the reason they gave. All optional, so every older row stays valid
-- and nothing that writes the old way breaks. The table stays append-only (the trigger from migration 004 still forbids update and delete).
ALTER TABLE staff_audit_log
  ADD COLUMN role       text,
  ADD COLUMN user_agent text,
  ADD COLUMN request_id text,
  ADD COLUMN target     text,
  ADD COLUMN outcome    text CHECK (outcome IN ('ok', 'denied', 'error', 'attempt')),
  ADD COLUMN reason     text;
CREATE INDEX staff_audit_log_request ON staff_audit_log (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX staff_audit_log_denied ON staff_audit_log (created_at DESC) WHERE outcome = 'denied';
