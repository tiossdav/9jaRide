#!/usr/bin/env bash
# Copies the production database from the VPS Postgres container into a Neon database, on the server (customer data never passes
# through a laptop), applies the application grants, and proves the copy: every table's row count and the ledger total must match.
#
#   load-data.sh /root/neon-load/target.env            # a rehearsal or the real load; never touches the source database
#
# target.env holds one line: NEON_MIGRATOR_URL=postgresql://jaride_migrator:...@<direct host>/<database>?sslmode=require
# The target database must be EMPTY and already have the roles and extensions (backend/db/roles/01_roles.sql).
# The source is only read (pg_dump). Nothing is deleted anywhere. The dump file is kept in /root/neon-load as a rollback artifact.
set -Eeuo pipefail
umask 077
ENVF="${1:?usage: load-data.sh <env file with NEON_MIGRATOR_URL>}"
PGC="${PG_CONTAINER:-hostinger-postgres-1}"
WORK=/root/neon-load; mkdir -p "$WORK"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DUMP="$WORK/prod-$STAMP.dump"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
trap 'log "FAILED near line $LINENO"; docker exec "$PGC" rm -f /tmp/load.dump /tmp/load.list /tmp/03.sql >/dev/null 2>&1 || true' ERR

[ -f "$WORK/03_app_grants.sql" ] || { echo "missing $WORK/03_app_grants.sql (copy backend/db/roles/03_app_grants.sql there)" >&2; exit 2; }
grep -q '^NEON_MIGRATOR_URL=' "$ENVF" || { echo "NEON_MIGRATOR_URL missing in $ENVF" >&2; exit 2; }

log "1/6 target must be empty and reachable"
TABLES=$(docker exec --env-file "$ENVF" "$PGC" sh -c 'psql "$NEON_MIGRATOR_URL" -tAc "select count(*) from pg_tables where schemaname = '"'"'public'"'"' and tablename <> '"'"'spatial_ref_sys'"'"'"')
[ "$TABLES" = "0" ] || { echo "target database already has $TABLES tables; refusing to load into it" >&2; exit 1; }

log "2/6 dump the source (read only)"
docker exec "$PGC" pg_dump -U jaride -d jaride -Fc --no-owner --no-acl > "$DUMP"
log "    dump: $(du -h "$DUMP" | cut -f1)"
docker cp "$DUMP" "$PGC:/tmp/load.dump"
# the PostGIS add-ons (tiger geocoder, topology, fuzzystrmatch) are not used by the application and are not needed in Neon
docker exec "$PGC" sh -c "pg_restore -l /tmp/load.dump | grep -v -E ' EXTENSION | COMMENT - EXTENSION |spatial_ref_sys| tiger | tiger_data | topology |topology_id_seq' > /tmp/load.list"

log "3/6 restore into Neon (objects are owned by the migrator login)"
docker exec --env-file "$ENVF" "$PGC" sh -c 'pg_restore -L /tmp/load.list --no-owner --no-acl -d "$NEON_MIGRATOR_URL" /tmp/load.dump' 2>&1 | tail -15 || true

log "4/6 application grants"
docker cp "$WORK/03_app_grants.sql" "$PGC:/tmp/03.sql"
docker exec --env-file "$ENVF" "$PGC" sh -c 'psql "$NEON_MIGRATOR_URL" -v ON_ERROR_STOP=1 -q -f /tmp/03.sql'

log "5/6 prove the copy: row counts per table, and the ledger total"
COUNTS_SQL="select table_name||'='||(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name not in ('spatial_ref_sys') order by 1"
docker exec "$PGC" psql -U jaride -d jaride -tAc "$COUNTS_SQL" > "$WORK/counts-source.txt"
docker exec --env-file "$ENVF" -e Q="$COUNTS_SQL" "$PGC" sh -c 'psql "$NEON_MIGRATOR_URL" -tAc "$Q"' > "$WORK/counts-target.txt"
if diff -q "$WORK/counts-source.txt" "$WORK/counts-target.txt" >/dev/null; then log "    ROW COUNTS MATCH on $(wc -l < "$WORK/counts-source.txt") tables"; else log "    ROW COUNTS DIFFER:"; diff "$WORK/counts-source.txt" "$WORK/counts-target.txt" || true; exit 1; fi
S=$(docker exec "$PGC" psql -U jaride -d jaride -tAc "select coalesce(sum(amount_kobo),0), count(*) from ledger_entries")
T=$(docker exec --env-file "$ENVF" "$PGC" sh -c 'psql "$NEON_MIGRATOR_URL" -tAc "select coalesce(sum(amount_kobo),0), count(*) from ledger_entries"')
[ "$S" = "$T" ] && log "    ledger total and entry count match ($T)" || { log "    LEDGER DIFFERS source=$S target=$T"; exit 1; }
docker exec --env-file "$ENVF" "$PGC" sh -c 'psql "$NEON_MIGRATOR_URL" -tAc "select max(name) from schema_migrations"' | sed 's/^/    newest migration in target: /'

log "6/6 clean up inside the container (the dump stays in $WORK)"
docker exec "$PGC" rm -f /tmp/load.dump /tmp/load.list /tmp/03.sql
log "DONE: $DUMP"
