#!/usr/bin/env bash
# 9jaRide off-site backup: database dump + uploaded files + recordings + configuration, each encrypted with age on this machine
# BEFORE it leaves, then uploaded to Backblaze B2 and checked. Run nightly by cron as root (see docs/BACKUPS.md).
#
#   backup.sh [--dry-run]     --dry-run does everything except the upload and keeps the encrypted files in the work folder.
#
# Secrets are read from the environment file only: never from arguments, never echoed, `set -x` is never used, and rclone
# output is filtered before it reaches the log.
set -Eeuo pipefail
umask 077

ENV_FILE="${BACKUP_ENV_FILE:-/etc/9jaride/backup.env}"
STATE_DIR="${BACKUP_STATE_DIR:-/var/lib/9jaride-backup}"
LOG="${BACKUP_LOG:-/var/log/9jaride-backup.log}"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$LOG" >&2; }
scrub() { sed -E 's/(key|secret|token)[^ ]*/\1=***/Ig'; }

# refuse a secrets file other people can read
if [ -f "$ENV_FILE" ] && [ "$(stat -c %a "$ENV_FILE")" != "600" ]; then
  echo "refusing to run: $ENV_FILE must be mode 600" >&2; exit 2
fi
set -a; . "$ENV_FILE"; set +a
mkdir -p "$STATE_DIR"; touch "$LOG"; chmod 600 "$LOG"

: "${AGE_RECIPIENTS:?AGE_RECIPIENTS is not set}" "${BACKUP_REMOTE:?BACKUP_REMOTE is not set}"
case "$AGE_RECIPIENTS" in *replace_with*) echo "AGE_RECIPIENTS still holds the placeholder" >&2; exit 2;; esac
PG_MODE="${PG_MODE:-docker}"; MIN_DUMP_BYTES="${MIN_DUMP_BYTES:-20000}"

WORK="$(mktemp -d "${BACKUP_WORK_BASE:-/var/tmp}/9jaride-backup.XXXXXX")"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
START=$(date +%s)

notify() { # $1 = ok|fail   $2 = message
  if [ -n "${HEALTHCHECK_URL:-}" ]; then
    if [ "$1" = ok ]; then curl -fsS -m 15 --retry 2 -o /dev/null "$HEALTHCHECK_URL" || true
    else curl -fsS -m 15 --retry 2 -o /dev/null --data-raw "$2" "${HEALTHCHECK_URL%/}/fail" || true; fi
  fi
  if [ "$1" = fail ] && [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    curl -fsS -m 15 --retry 2 -o /dev/null -H 'Content-Type: application/json' \
      --data "{\"text\":\"9jaRide BACKUP FAILED on $(hostname): $2\"}" "$ALERT_WEBHOOK_URL" || true
  fi
}
wipe_plain() { find "$WORK" -type f -name '*.plain*' -exec shred -u {} + 2>/dev/null || true; }
cleanup() { wipe_plain; [ "$DRY" = 1 ] || rm -rf "$WORK"; }
on_error() {
  local rc=$? line=$1
  log "FAILED (exit $rc) near line $line"
  printf '{"ok":false,"at":"%s","stamp":"%s"}\n' "$(date -u +%FT%TZ)" "$STAMP" > "$STATE_DIR/last-status.json"
  notify fail "step failed near line $line (exit $rc); see $LOG"
  exit "$rc"
}
trap 'on_error $LINENO' ERR
trap cleanup EXIT

encrypt() { # $1 plain file, $2 output
  local args=() r
  for r in $AGE_RECIPIENTS; do args+=(-r "$r"); done
  age "${args[@]}" -o "$2" "$1"
}
dbexec() { docker compose -f "$COMPOSE_FILE" --env-file "$COMPOSE_ENV_FILE" exec -T "$PG_SERVICE" "$@"; }

log "backup $STAMP started (pg_mode=$PG_MODE dry=$DRY)"

# ---- 1. database: a custom-format dump (restorable table by table), checked before it is encrypted
DUMP="$WORK/db.plain"
if [ "$PG_MODE" = docker ]; then dbexec pg_dump -U "$PG_USER" -d "$PG_DB" -Fc --no-owner --no-acl > "$DUMP"
else pg_dump -Fc --no-owner --no-acl > "$DUMP"; fi      # PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE come from the environment file
SZ=$(stat -c %s "$DUMP")
if [ "$SZ" -lt "$MIN_DUMP_BYTES" ]; then log "dump is only $SZ bytes (below $MIN_DUMP_BYTES): treating as failed"; false; fi
if [ "$PG_MODE" = docker ]; then dbexec pg_restore --list < "$DUMP" > "$WORK/db.plain.toc"; else pg_restore --list "$DUMP" > "$WORK/db.plain.toc"; fi
if ! grep -q 'TABLE DATA public ledger_entries ' "$WORK/db.plain.toc"; then log "dump has no ledger_entries data section: failed"; false; fi
encrypt "$DUMP" "$WORK/db-$STAMP.dump.age"

# ---- 2. files that live outside the database (a database dump does NOT contain these)
for vol in ${FILE_VOLUMES:-}; do
  docker volume inspect "$vol" >/dev/null
  docker run --rm -v "$vol":/data:ro alpine:3.20 tar -C /data -cf - . > "$WORK/$vol.plain.tar"
  tar -tf "$WORK/$vol.plain.tar" >/dev/null                    # the archive must at least be readable
  encrypt "$WORK/$vol.plain.tar" "$WORK/files-$vol-$STAMP.tar.age"
done

# ---- 3. configuration and secrets (compose file, nginx vhosts, .env including the recordings key)
if [ -n "${CONFIG_PATHS:-}" ]; then
  # shellcheck disable=SC2086
  tar -cf "$WORK/config.plain.tar" $CONFIG_PATHS 2>/dev/null || [ $? -eq 1 ]   # exit 1 = a file changed while being read: acceptable
  encrypt "$WORK/config.plain.tar" "$WORK/config-$STAMP.tar.age"
fi
wipe_plain

# ---- 4. manifest: what was produced, with hashes of the ENCRYPTED files
( cd "$WORK" && sha256sum ./*.age > "manifest-$STAMP.sha256" )
FILES_JSON=$(cd "$WORK" && ls ./*.age | sed 's|^\./||; s|.*|"&"|' | paste -sd,)
printf '{"stamp":"%s","host":"%s","pg_mode":"%s","db_dump_bytes":%s,"files":[%s]}\n' "$STAMP" "$(hostname)" "$PG_MODE" "$SZ" "$FILES_JSON" > "$WORK/manifest-$STAMP.json"

if [ "$DRY" = 1 ]; then log "dry run: encrypted files are in $WORK"; trap - ERR EXIT; exit 0; fi

# ---- 5. upload, then prove it arrived intact
DAY=$(date -u +%d); DOW=$(date -u +%u)
TIER="daily"; [ "$DOW" = 7 ] && TIER="weekly"; [ "$DAY" = 01 ] && TIER="monthly"
DEST="$BACKUP_REMOTE/$TIER/$STAMP"
rclone copy "$WORK" "$DEST" --log-level NOTICE --transfers 2 --checksum 2>&1 | scrub | tee -a "$LOG" >&2
[ "${PIPESTATUS[0]}" -eq 0 ] || { log "upload failed"; false; }
rclone check "$WORK" "$DEST" --one-way --log-level NOTICE 2>&1 | scrub | tee -a "$LOG" >&2
[ "${PIPESTATUS[0]}" -eq 0 ] || { log "uploaded copy does not match the local files"; false; }

# ---- 6. prune beyond the keep windows. A key without deleteFiles cannot do this (intended: B2 lifecycle rules expire instead).
prune() { rclone delete "$BACKUP_REMOTE/$1" --min-age "$2" --rmdirs --log-level ERROR >/dev/null 2>&1 || log "prune of $1: nothing to prune, or the key has no delete right (bucket lifecycle rules expire old backups)"; }
prune daily   "${KEEP_DAILY:-14}d"
prune weekly  "$(( ${KEEP_WEEKLY:-8} * 7 ))d"
prune monthly "$(( ${KEEP_MONTHLY:-12} * 31 ))d"

ELAPSED=$(( $(date +%s) - START ))
printf '{"ok":true,"at":"%s","stamp":"%s","tier":"%s","seconds":%d}\n' "$(date -u +%FT%TZ)" "$STAMP" "$TIER" "$ELAPSED" > "$STATE_DIR/last-status.json"
log "backup $STAMP OK ($TIER, ${ELAPSED}s)"
notify ok ""
