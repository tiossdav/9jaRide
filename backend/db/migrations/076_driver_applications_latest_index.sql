-- One lookup that read the whole table once per driver, because nothing indexed the pair it asks by. Additive: one index, no data touched.
--
-- driver_applications (driver_id, submitted_at DESC)   a driver's latest application. The admin drivers list asks it for every driver it filters (the stage of a driver is
--                                                      the status of their latest application) and for every row it shows. Measured on 17,155 drivers and 4,401 applications:
--                                                      one filtered count took 8,149 ms, down to 44 ms. Without it the stage filter on the admin drivers list took 10 to 17 seconds.
CREATE INDEX IF NOT EXISTS driver_applications_latest ON driver_applications (driver_id, submitted_at DESC);
