-- Run by jaride_migrator after EVERY migration run (it is idempotent), before the new API version starts.
-- Deny by default: the application role is stripped of everything on the tables the migrator owns, then given exactly the rights
-- listed below. The list is the result of reading every SQL statement in backend/src and then proving it by running the whole
-- integration suite as jaride_app (see docs/DB_ROLES.md).
--
--   S select   I insert   U update (also needed for SELECT ... FOR UPDATE and ON CONFLICT DO UPDATE)   D delete
--
-- Append-only tables (ledger, fares, audit trail, messages, ratings, uploaded files...) get S and I only. The database already
-- has triggers that refuse UPDATE and DELETE there; withholding the privilege means a bug or an injection never even reaches the
-- trigger, and the trigger cannot be disabled (that needs ownership). TRUNCATE, REFERENCES, TRIGGER and all DDL are never granted.
--
-- A table that exists but is in neither list below stops the run with an error: whoever adds a table must decide, here, what
-- the application may do with it.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  rights constant text[][] := ARRAY[
    ['app_config','SIU'], ['application_documents','SID'], ['asset_types','SIU'], ['category_pause','SIU'], ['auth_sessions','SIU'], ['businesses','SIU'],
    ['bonus_awards','SIU'], ['bonus_settings','SIU'], ['bonus_rules','SIU'], ['referrals','SIU'], ['application_drafts','SIUD'], ['driver_applications','SIU'], ['driver_destination_uses','SIU'], ['driver_heading_spots','SIUD'], ['driver_identifiers','SID'], ['driver_location_points','SI'], ['driver_recording_consents','SIU'],
    ['email_verifications','SIU'], ['verified_emails','SIU'],
    ['exception_resolutions','SI'], ['fare_quotes','SI'], ['file_blobs','SI'], ['fleet_engine_sync','SIU'], ['fleet_vehicle_images','SID'], ['fleet_vehicles','SIU'],
    ['home_cards','SIUD'], ['identity_checks','SIU'], ['ledger_accounts','SIU'], ['ledger_adjustments','SIU'], ['ledger_balances','S'], ['ledger_entries','SI'],
    ['ledger_transactions','SI'], ['message_deliveries','SIU'], ['otp_challenges','SIU'], ['payment_intents','SIU'],
    ['payout_requests','SIU'], ['pricing_versions','SIUD'], ['promo_codes','SIU'], ['provider_events','SIU'], ['push_tokens','SIUD'],
    ['reconciliation_findings','SI'], ['reconciliation_runs','SIU'], ['ride_chat_reads','SIU'], ['ride_destination_changes','SI'],
    ['ride_fare_lines','SI'], ['ride_fares','SI'], ['ride_messages','SI'], ['ride_offers','SIU'], ['ride_ratings','SI'],
    ['ride_schedules','SIU'], ['ride_status_history','SI'], ['rider_flags','SI'], ['rider_kyc','SIUD'], ['ride_stopovers','SIU'], ['ride_tracking','SIU'], ['rides','SIU'], ['setting_versions','SIUD'],
    ['security_events','SIUD'], ['sos_events','SIU'], ['sos_timeline','SI'], ['staff_audit_log','SI'], ['staff_password_resets','SIU'], ['staff_users','SIU'], ['staff_notification_seen','SIU'], ['ride_cash_issues','SIU'], ['stakeholder_payouts','SIU'],
    ['support_chat_messages','SIUD'], ['support_notes','SI'], ['surge_zones','SIUD'], ['pricing_zones','SIUD'], ['recording_blobs','SIUD'], ['zone_demand_snapshots','SID'], ['toll_points','SIUD'], ['support_tickets','SIU'], ['trip_distance_checks','SIU'], ['trip_reviews','SIU'], ['trip_safety_checks','SIU'], ['rider_location_points','SID'], ['trip_trail_holds','SI'], ['trip_recordings','SIU'], ['uploaded_files','SI'],
    ['user_messages','SIU'], ['user_status_events','SI'], ['users','SIU'], ['vehicle_arrangements','S'], ['vehicle_assignments','SIU'],
    ['vehicle_deductions','SI'], ['vehicle_owners','SI'], ['vehicle_plan_payments','SI'], ['vehicle_plans','SIU'],
    ['vehicle_payment_contributions','SI'], ['vehicle_payment_events','SI'], ['vehicle_payment_plans','SIU'],
    ['vehicle_status_events','SI'], ['vehicles','SIU'], ['wallet_holds','SIU']
  ];
  -- tables the application deliberately has NO access to
  no_access constant text[] := ARRAY['schema_migrations', 'driver_payout_accounts', 'trip_trail_archive', 'driver_location_points_legacy'];
  t record;
  i int;
  priv text;
  listed boolean;
BEGIN
  IF current_user = 'jaride_app' THEN RAISE EXCEPTION 'run this as the migrator, not as the application role'; END IF;

  -- 1. strip everything the application role holds on the objects we own
  FOR t IN SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'S') AND pg_get_userbyid(c.relowner) = current_user LOOP
    EXECUTE format('REVOKE ALL ON %s FROM jaride_app', t.name);
  END LOOP;

  -- 2. every table must be classified; then grant
  FOR t IN SELECT c.relname AS name, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') AND NOT c.relispartition
              AND pg_get_userbyid(c.relowner) = current_user ORDER BY c.relname LOOP
    listed := t.name = ANY (no_access);
    FOR i IN 1 .. array_length(rights, 1) LOOP
      IF rights[i][1] = t.name THEN
        listed := true;
        priv := rights[i][2];
        EXECUTE format('GRANT %s ON %I TO jaride_app', concat_ws(', ',
          CASE WHEN priv LIKE '%S%' THEN 'SELECT' END, CASE WHEN priv LIKE '%I%' THEN 'INSERT' END,
          CASE WHEN priv LIKE '%U%' THEN 'UPDATE' END, CASE WHEN priv LIKE '%D%' THEN 'DELETE' END), t.name);
      END IF;
    END LOOP;
    IF NOT listed THEN
      RAISE EXCEPTION 'table % is not classified in db/roles/03_app_grants.sql: add it to "rights" or "no_access"', t.name;
    END IF;
  END LOOP;

  -- 3. sequences: the application may take the next number of those belonging to a table it may insert into
  FOR t IN SELECT format('%I.%I', sn.nspname, s.relname) AS name
             FROM pg_class s JOIN pg_namespace sn ON sn.oid = s.relnamespace
             JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i') AND d.refclassid = 'pg_class'::regclass
             JOIN pg_class tbl ON tbl.oid = d.refobjid
            WHERE s.relkind = 'S' AND sn.nspname = 'public' AND has_table_privilege('jaride_app', tbl.oid, 'INSERT') LOOP
    EXECUTE format('GRANT USAGE ON SEQUENCE %s TO jaride_app', t.name);
  END LOOP;

  -- 4. the only functions the application may call itself (everything else runs as a trigger, or is not callable by it)
  IF to_regprocedure('retire_location_points(integer)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION archive_trip_trail(uuid, text), retire_location_points(integer), archived_trip_trail(uuid) TO jaride_app;
  END IF;
  IF to_regprocedure('retire_ride_messages(integer)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION retire_ride_messages(integer) TO jaride_app;
  END IF;
  IF to_regprocedure('archive_trail_points(uuid,text,jsonb)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION archive_trail_points(uuid, text, jsonb) TO jaride_app;
  END IF;
END $$;
COMMIT;
