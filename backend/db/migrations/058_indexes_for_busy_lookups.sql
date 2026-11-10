-- Two lookups that read the whole table every time, because nothing indexed the column they ask by. Additive: two indexes, no data touched.
--
-- ride_status_history (ride_id, id)   a ride's status changes. Asked on every poll of a ride in progress (when it began, when the driver arrived, the receipt, the tracking
--                                     page...) and the table grows by about seven rows per trip. Measured on 1.4 million rows (200,000 trips): 27.9 ms and a read of the
--                                     whole table, down to 0.05 ms and five pages.
-- wallet_holds (account_id)           the money held for rides in progress, added up on every wallet read. Only the ACTIVE holds are indexed (about one per trip in progress,
--                                     the rest of the table is history), so the index stays tiny. Measured on 201,000 holds with 1,000 active: 8.2 ms down to 0.03 ms; the
--                                     index is 48 kB.
CREATE INDEX IF NOT EXISTS ride_status_history_ride ON ride_status_history (ride_id, id);
CREATE INDEX IF NOT EXISTS wallet_holds_active ON wallet_holds (account_id) WHERE status = 'ACTIVE';
