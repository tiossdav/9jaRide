#!/usr/bin/env bash
# Nightly dump of the Neon database to this server's disk (a second layer beside Neon's own point-in-time restore).
# Run by cron as root. Uses a Postgres 18 client in a throwaway container, because a Postgres 16 pg_dump refuses to dump a newer server.
#
#   nightly-dump.sh            real run
# Settings come from the environment, with these defaults:
#   NEON_ENV_FILE=/root/neon-load/final.env   (one line: NEON_MIGRATOR_URL=postgresql://...direct host.../jaride?sslmode=require)
#   DUMP_DIR=/root/db-backups   KEEP_DAYS=14   HEALTHCHECK_URL=(optional ping URL: success pings it, failure pings .../fail)
# The connection string is never printed or put on a command line; it reaches pg_dump through --env-file.
set -Eeuo pipefail
umask 077
ENVF="${NEON_ENV_FILE:-/root/neon-load/final.env}"
DIR="${DUMP_DIR:-/root/db-backups}"
KEEP="${KEEP_DAYS:-14}"
IMG="${PG_IMAGE:-postgres:18-alpine}"
LOG="${DUMP_LOG:-/var/log/9jaride-neon-dump.log}"
mkdir -p "$DIR"; touch "$LOG"; chmod 600 "$LOG"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$LOG"; }
OUT="$DIR/neon-$(date -u +%F).dump"
TMP="$OUT.partial"
notify() { [ -n "${HEALTHCHECK_URL:-}" ] && curl -fsS -m 15 --retry 2 -o /dev/null "${HEALTHCHECK_URL%/}$1" || true; }
trap 'rc=$?; log "FAILED (exit $rc) near line $LINENO"; rm -f "$TMP"; notify /fail; exit $rc' ERR

log "dump starting"
docker run --rm --env-file "$ENVF" "$IMG" sh -c 'pg_dump "$NEON_MIGRATOR_URL" -Fc --no-owner --no-acl' > "$TMP"
SIZE=$(stat -c %s "$TMP")
[ "$SIZE" -ge 20000 ] || { log "dump is only $SIZE bytes: treating as failed"; false; }
# the dump must be readable and contain the money ledger
LIST=$(docker run --rm -i "$IMG" pg_restore -l < "$TMP")
case "$LIST" in *'TABLE DATA public ledger_entries '*) ;; *) log "dump has no ledger_entries data: treating as failed"; false;; esac
mv "$TMP" "$OUT"
find "$DIR" -name 'neon-*.dump' -mtime +"$KEEP" -delete
log "OK $OUT ($SIZE bytes)"
notify ""
