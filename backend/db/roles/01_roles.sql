-- Run ONCE per Postgres server, by an administrator (a superuser, or on a managed service its admin user). Safe to run again.
--
--   psql "postgres://<admin>@<host>/postgres" -v dbname=jaride -v migrator_pw='...' -v app_pw='...' -f db/roles/01_roles.sql
--
-- Creates two ordinary login roles. Neither is a superuser, neither can create roles or databases, neither can read other databases.
--
--   jaride_migrator  owns the tables and runs the migrations. It can create and change objects in the schema `public` of this
--                    database, and nothing else: it cannot create extensions (an administrator does that, below), cannot touch
--                    other databases, and is not used by the running application.
--   jaride_app       what the running API connects as. No ownership, no DDL, no TRIGGER, no TRUNCATE. Its table-by-table rights
--                    come from 02_app_grants.sql.
\set ON_ERROR_STOP on

SELECT format('CREATE ROLE jaride_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5 PASSWORD %L', :'migrator_pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'jaride_migrator') \gexec
SELECT format('CREATE ROLE jaride_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 60 PASSWORD %L', :'app_pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'jaride_app') \gexec
ALTER ROLE jaride_migrator PASSWORD :'migrator_pw';
ALTER ROLE jaride_app PASSWORD :'app_pw';

-- nobody but these roles (and the administrator) may even connect to this database
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'dbname') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO jaride_migrator, jaride_app', :'dbname') \gexec

\connect :dbname

-- Extensions need a superuser (PostGIS is not a "trusted" extension), so the administrator installs them here once.
-- The migrations still say CREATE EXTENSION IF NOT EXISTS; with the extension present that is a no-op the migrator is allowed to run.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO jaride_migrator;
GRANT USAGE ON SCHEMA public TO jaride_app;
ALTER ROLE jaride_app IN DATABASE :"dbname" SET search_path = public;
ALTER ROLE jaride_migrator IN DATABASE :"dbname" SET search_path = public;
