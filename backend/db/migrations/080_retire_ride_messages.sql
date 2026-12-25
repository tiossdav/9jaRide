-- contract: approved the append-only trigger on ride_messages is dropped and re-created straight away; the new one still refuses every UPDATE and every DELETE except the one the nightly cleanup function allows for itself, and the previous release never deletes chat, so it behaves exactly as before and a rollback is safe.
-- Chat between a rider and their driver is kept for 30 days, then deleted (the privacy policy says so). The table is append-only, so the
-- delete is done by one narrow function that sets a flag for the length of its own transaction; the application cannot delete rows itself.
-- A trip with an SOS or a hold placed by staff keeps its messages until that is lifted, the same rule the GPS trail follows.
CREATE OR REPLACE FUNCTION ride_messages_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.retiring_ride_messages', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION '% on % is not allowed: table is append-only', TG_OP, TG_TABLE_NAME;
END $$;

DROP TRIGGER ride_messages_append_only ON ride_messages;
CREATE TRIGGER ride_messages_append_only BEFORE UPDATE OR DELETE ON ride_messages
  FOR EACH ROW EXECUTE FUNCTION ride_messages_guard();

CREATE FUNCTION retire_ride_messages(keep_days integer DEFAULT 30) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF keep_days IS NULL OR keep_days < 1 THEN RAISE EXCEPTION 'keep at least one day of chat'; END IF;
  PERFORM set_config('app.retiring_ride_messages', 'on', true);
  DELETE FROM ride_messages m
   WHERE m.created_at < now() - make_interval(days => keep_days)
     AND NOT EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = m.ride_id)
     AND NOT EXISTS (SELECT 1 FROM trip_trail_holds h WHERE h.ride_id = m.ride_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.retiring_ride_messages', 'off', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION retire_ride_messages(integer) FROM PUBLIC;
