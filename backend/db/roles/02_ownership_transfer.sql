-- Run ONCE, by an administrator, on a database that already exists and was created by a superuser (today: the user `jaride`).
-- Hands every table, view, sequence and function in `public` to jaride_migrator, so later migrations can alter them and the
-- application role (which owns nothing) cannot. Skips anything that belongs to an extension (PostGIS's own tables).
-- A fresh database does not need this: when jaride_migrator runs the migrations it owns what it creates.
--
--   psql "postgres://<admin>@<host>/<dbname>" -f db/roles/02_ownership_transfer.sql
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE o record;
BEGIN
  FOR o IN
    SELECT c.oid, c.relkind, format('%I.%I', n.nspname, c.relname) AS name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S') AND NOT c.relispartition
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')            -- not an extension's own object
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'a' AND d.refclassid = 'pg_class'::regclass)  -- owned sequences follow their table
       AND pg_get_userbyid(c.relowner) <> 'jaride_migrator'
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO jaride_migrator',
      CASE o.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, o.name);
  END LOOP;
  FOR o IN
    SELECT p.oid, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS name
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
       AND pg_get_userbyid(p.proowner) <> 'jaride_migrator'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO jaride_migrator', o.name);
  END LOOP;
END $$;
COMMIT;
