-- Destination Mode ("Preferred Route"): a driver turns it on for a place and is offered only rides going there. They may turn it on twice a day (Lagos time).
-- This counts the uses; which place is on is held in Valkey and ends when the driver goes offline. The earlier driver_heading_spots table is no longer used;
-- it is left in place (nothing is dropped in the same release that stops using it, see docs/CI_CD.md, expand/contract).
CREATE TABLE IF NOT EXISTS driver_destination_uses (
  driver_id  uuid NOT NULL REFERENCES users(id),
  day        date NOT NULL,
  uses       integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, day)
);
