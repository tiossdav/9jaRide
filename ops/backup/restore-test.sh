#!/usr/bin/env bash
# Proves that a backup can really be restored. Run it on a machine that is NOT the production server (your PC with Docker, or a
# throwaway VPS). It never connects to production: it downloads the encrypted backup, decrypts it with YOUR private key, restores
# the database into a disposable PostGIS container and checks the result. Everything it creates is deleted at the end.
#
#   AGE_IDENTITY=~/9jaride-backup.key  RESTORE_ENV=./restore.env  ./restore-test.sh [<tier>/<stamp>]
#
# With no argument the newest backup is used. Needs: docker, rclone, age, sha256sum, tar.
# restore.env holds only the B2 settings (use a READ-ONLY key) and BACKUP_REMOTE, like backup.env without the rest.
set -Eeuo pipefail
umask 077

: "${AGE_IDENTITY:?set AGE_IDENTITY to the file holding your age PRIVATE key}"
RESTORE_ENV="${RESTORE_ENV:-./restore.env}"
[ -f "$AGE_IDENTITY" ] || { echo "no such identity file: $AGE_IDENTITY" >&2; exit 2; }
set -a; . "$RESTORE_ENV"; set +a
: "${BACKUP_REMOTE:?BACKUP_REMOTE missing in $RESTORE_ENV}"

WORK="$(mktemp -d)"
NAME="restoretest-$$"
PASS=0; FAILN=0
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; find "$WORK" -type f -exec shred -u {} + 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT
ok()   { echo "  PASS  $*"; PASS=$((PASS+1)); }
bad()  { echo "  FAIL  $*"; FAILN=$((FAILN+1)); }
psqlq() { docker exec -i "$NAME" psql -U postgres -d restored -tA -v ON_ERROR_STOP=1 -c "$1"; }

# ---- 1. pick and download
TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  TARGET=$(for t in daily weekly monthly; do { rclone lsf "$BACKUP_REMOTE/$t" --dirs-only 2>/dev/null || true; } | sed "s|^|$t/|; s|/\$||"; done | sort -t/ -k2 | tail -1)
fi
[ -n "$TARGET" ] || { echo "no backups found under $BACKUP_REMOTE" >&2; exit 1; }
echo "Restoring $TARGET"
rclone copy "$BACKUP_REMOTE/$TARGET" "$WORK/dl" --log-level ERROR

# ---- 2. integrity of what came back
echo "1. downloaded files"
( cd "$WORK/dl" && sha256sum -c manifest-*.sha256 --quiet ) && ok "every file matches the hash recorded at backup time" || bad "hash mismatch: the stored copy is damaged"
STAMP=$(basename "$TARGET")
AGE_DAYS=$(( ( $(date -u +%s) - $(date -u -d "${STAMP:0:4}-${STAMP:4:2}-${STAMP:6:2} ${STAMP:9:2}:${STAMP:11:2}:${STAMP:13:2}" +%s) ) / 86400 ))
[ "$AGE_DAYS" -le 2 ] && ok "backup is $AGE_DAYS day(s) old" || bad "newest backup is $AGE_DAYS days old"

# ---- 3. decrypt and restore the database into a disposable container
echo "2. database"
age -d -i "$AGE_IDENTITY" -o "$WORK/db.dump" "$WORK"/dl/db-*.dump.age && ok "database dump decrypts with your private key" || { bad "cannot decrypt (wrong key?)"; exit 1; }
# The scratch server must be the same major version as the one that made the dump (production is on Neon, Postgres 18): an older pg_restore refuses a newer dump.
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=restoretest --network none "${RESTORE_IMAGE:-postgis/postgis:18-3.6}" >/dev/null
for i in $(seq 1 60); do docker exec "$NAME" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
docker exec "$NAME" psql -U postgres -qc 'CREATE DATABASE restored' >/dev/null
docker exec -i "$NAME" pg_restore -U postgres -d restored --no-owner --no-acl --exit-on-error < "$WORK/db.dump" 2> "$WORK/restore.err" \
  && ok "pg_restore finished without errors" || { bad "pg_restore failed: $(head -3 "$WORK/restore.err")"; }

# ---- 4. does the restored data make sense?
LATEST_MIG=$(ls "$(dirname "$0")"/../../backend/db/migrations 2>/dev/null | sort | tail -1 || true)
MIGS=$(psqlq "SELECT count(*) FROM schema_migrations")
[ "${MIGS:-0}" -gt 0 ] && ok "schema_migrations has $MIGS rows (newest: $(psqlq "SELECT max(name) FROM schema_migrations"))" || bad "no migrations recorded"
[ -z "$LATEST_MIG" ] || { [ "$(psqlq "SELECT max(name) FROM schema_migrations")" = "$LATEST_MIG" ] && ok "restored schema is at the newest migration in this checkout" || echo "  note  restored schema differs from this checkout's newest migration ($LATEST_MIG): fine if production is behind or ahead"; }
IMB=$(psqlq "SELECT COALESCE(SUM(amount_kobo),0) FROM ledger_entries")
[ "$IMB" = "0" ] && ok "ledger balances: debits and credits sum to 0" || bad "LEDGER IMBALANCE of $IMB kobo in the restored data"
BADTX=$(psqlq "SELECT count(*) FROM (SELECT transaction_id FROM ledger_entries GROUP BY 1 HAVING SUM(amount_kobo) <> 0) x")
[ "$BADTX" = "0" ] && ok "every ledger transaction balances on its own" || bad "$BADTX unbalanced ledger transactions"
echo "  info  rows: users=$(psqlq 'SELECT count(*) FROM users') rides=$(psqlq 'SELECT count(*) FROM rides') ledger_entries=$(psqlq 'SELECT count(*) FROM ledger_entries') payment_intents=$(psqlq 'SELECT count(*) FROM payment_intents')"
[ "$(psqlq "SELECT count(*) FROM pg_trigger WHERE tgname LIKE '%append_only'")" -gt 5 ] && ok "append-only triggers came back" || bad "append-only triggers are missing"
[ "$(psqlq "SELECT count(*) FROM pg_extension WHERE extname = 'postgis'")" = "1" ] && ok "PostGIS present" || bad "PostGIS missing"

# ---- 5. files
echo "3. files"
for f in "$WORK"/dl/files-*.tar.age; do
  [ -e "$f" ] || { echo "  note  no file archives in this backup (FILE_VOLUMES empty?)"; break; }
  age -d -i "$AGE_IDENTITY" -o "$WORK/f.tar" "$f" && N=$(tar -tf "$WORK/f.tar" | grep -vc '/$' || true) && ok "$(basename "$f"): $N files, archive readable"
  rm -f "$WORK/f.tar"
done
UP=$(psqlq "SELECT count(*) FROM uploaded_files")
echo "  info  database lists $UP uploaded files (the uploads archive should hold about as many, unless FILE_STORAGE=db)"
if [ -e "$WORK"/dl/config-*.tar.age ]; then
  age -d -i "$AGE_IDENTITY" -o "$WORK/c.tar" "$WORK"/dl/config-*.tar.age && tar -tf "$WORK/c.tar" | grep -q '\.env$' && ok "configuration archive holds the .env (needed for the recordings key)" || bad "configuration archive has no .env"
fi

echo; echo "RESULT: $PASS passed, $FAILN failed"
[ "$FAILN" -eq 0 ]
