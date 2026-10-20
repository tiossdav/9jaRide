#!/usr/bin/env bash
# 9jaride-deploy: the one supported way to put a released version of the API on the server, and to take it back.
#
#   9jaride-deploy deploy vX.Y.Z [--with-migrations | --no-migrations] [--dry-run]
#   9jaride-deploy rollback [vX.Y.Z]
#   9jaride-deploy status
#   9jaride-deploy grants        (only gives the application login its rights on the tables again: safe to repeat, changes no data)
#
# What "deploy" does, in order, stopping at the first thing that is wrong:
#   1. only a tag vX.Y.Z that is on the main branch is accepted (so only reviewed, promoted code can go live);
#   2. if the release changes the database (new files in backend/db/migrations) it refuses unless you say --with-migrations;
#   3. a database backup is taken (BACKUP_CMD), and the deploy stops if the backup fails;
#   4. the exact tagged code is built into an image named IMAGE_REPO:vX.Y.Z; the image that was running is kept as IMAGE_REPO:before-vX.Y.Z;
#   5. migrations run (only with the flag), as the migrator database role, and then the application login is given its rights on the tables
#      (db/roles/03_app_grants.sql). Without that step a table a release adds would exist but the running API could not use it, and the health
#      check would still pass;
#   6. the API container is replaced; the new one must answer /health three times in a row within 90 seconds;
#   7. if it does not, the previous image is put back by itself and the deploy ends with an error.
# Everything is written to the deploy log. Settings are in a small file (see deploy.conf.example), never in this script.
set -Eeuo pipefail
umask 077

CONF="${DEPLOY_CONF:-/etc/9jaride/deploy.conf}"
[ -r "$CONF" ] || { echo "cannot read the settings file $CONF" >&2; exit 2; }
# shellcheck disable=SC1090
. "$CONF"
: "${APP_DIR:?APP_DIR missing in $CONF}" "${COMPOSE_DIR:?}" "${IMAGE_REPO:?}" "${HEALTH_URL:?}"
SERVICE="${SERVICE:-api}"
ENV_FILE="${ENV_FILE:-$COMPOSE_DIR/.env}"
LOG="${DEPLOY_LOG:-/var/log/9jaride-deploy.log}"
STATE="${STATE_FILE:-$APP_DIR/.deployed-version}"
PREV_STATE="$STATE.previous"
KEEP_IMAGES="${KEEP_IMAGES:-5}"
BACKUP_CMD="${BACKUP_CMD:-}"                    # empty = no backup (only for a rehearsal)
MIGRATE_URL_VAR="${MIGRATE_URL_VAR:-NEON_MIGRATOR_URL}"   # the NAME of the setting that holds the migrator connection string
MIGRATIONS_DIR="${MIGRATIONS_DIR:-backend/db/migrations}"
HEALTH_WINDOW="${HEALTH_WINDOW:-90}"
[ -n "${COMPOSE_PROJECT_NAME:-}" ] && export COMPOSE_PROJECT_NAME

touch "$LOG"; chmod 600 "$LOG" 2>/dev/null || true
log() { printf '%s %s %s\n' "$(date -u +%FT%TZ)" "${SUDO_USER:-${USER:-root}}" "$*" | tee -a "$LOG" >&2; }
die() { log "STOPPED: $*"; exit 1; }
compose() { (cd "$COMPOSE_DIR" && docker compose --env-file "$ENV_FILE" "$@"); }
healthy_once() { curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"ok":true'; }

# three answers in a row, each a second apart, before HEALTH_WINDOW seconds are up
wait_healthy() {
  local ok=0 waited=0
  while [ "$waited" -lt "$HEALTH_WINDOW" ]; do
    if healthy_once; then ok=$((ok + 1)); [ "$ok" -ge 3 ] && return 0; else ok=0; fi
    sleep 1; waited=$((waited + 1))
  done
  return 1
}

current_version() { cat "$STATE" 2>/dev/null || echo unknown; }
image_exists() { docker image inspect "$IMAGE_REPO:$1" >/dev/null 2>&1; }

start_image() {   # make IMAGE_REPO:$1 the one that runs
  docker tag "$IMAGE_REPO:$1" "$IMAGE_REPO:latest"
  compose up -d --no-build --no-deps "$SERVICE" >/dev/null
}

prune_images() {
  # keep the newest KEEP_IMAGES release tags and the "before-" tags that go with them; never touch :latest or an image in use
  docker images "$IMAGE_REPO" --format '{{.Tag}} {{.CreatedAt}}' | awk '$1 ~ /^v[0-9]/ {print $1}' | sort -V -r | tail -n +"$((KEEP_IMAGES + 1))" |
  while read -r old; do docker rmi "$IMAGE_REPO:$old" "$IMAGE_REPO:before-$old" >/dev/null 2>&1 || true; done
}

cmd_deploy() {
  local version="${1:-}"; shift || true
  local migrate="ask" dry=no
  for a in "$@"; do case "$a" in --with-migrations) migrate=yes ;; --no-migrations) migrate=no ;; --dry-run) dry=yes ;; *) die "unknown option $a" ;; esac; done
  [[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "give a release like v1.4.0 (got '$version')"

  exec 9>"$APP_DIR/.deploy.lock"; flock -n 9 || die "another deploy is running"
  cd "$APP_DIR"
  # the checkout on the server may be a shallow one (made with --depth 1): the check that a tag is on main needs the whole history
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch --quiet --unshallow --tags origin || die "could not fetch the full history"; fi
  git fetch --quiet --tags origin || die "could not fetch the repository"
  git rev-parse -q --verify "refs/tags/$version^{commit}" >/dev/null || die "the tag $version does not exist"
  git merge-base --is-ancestor "refs/tags/$version" origin/main || die "$version is not on the main branch: only promoted code can be deployed"
  local current; current="$(current_version)"
  [ "$current" = "$version" ] && die "$version is already the running version"
  log "deploy $version starting (running now: $current)"

  # database changes in this release
  local changes=""
  if [ "$current" != unknown ] && git rev-parse -q --verify "refs/tags/$current^{commit}" >/dev/null; then
    changes="$(git diff --name-only "refs/tags/$current" "refs/tags/$version" -- "$MIGRATIONS_DIR" | tr '\n' ' ')"
    if [ -n "$changes" ] && [ "$migrate" != yes ]; then die "this release changes the database ($changes). Review them, then run again with --with-migrations."; fi
    [ -z "$changes" ] && [ "$migrate" = yes ] && log "note: --with-migrations given but no migration file changed; the runner will do nothing"
  else
    [ "$migrate" = ask ] && die "the running version is not recorded yet (first deploy with this script): say --with-migrations or --no-migrations after checking the database is up to date"
  fi

  if [ "$dry" = yes ]; then log "DRY RUN: $version passes every check (on main, ${changes:-no database changes}). Nothing was changed."; return 0; fi

  if [ -n "$BACKUP_CMD" ]; then
    log "taking a database backup first"
    DUMP_DIR="${BACKUP_DIR:-/root/db-backups/pre-deploy}" bash -c "$BACKUP_CMD" || die "the backup failed, nothing was changed"
  else log "no backup command configured (rehearsal)"; fi

  git checkout --quiet --detach "refs/tags/$version" || die "could not check out $version"
  image_exists latest && docker tag "$IMAGE_REPO:latest" "$IMAGE_REPO:before-$version"
  log "building $version"
  compose build "$SERVICE" >/dev/null 2>>"$LOG" || { log "build failed: nothing was replaced"; exit 1; }
  docker tag "$IMAGE_REPO:latest" "$IMAGE_REPO:$version"

  if [ "$migrate" = yes ]; then
    log "running the database migrations as the migrator role"
    local url; url="$(grep -E "^$MIGRATE_URL_VAR=" "$ENV_FILE" | head -1 | cut -d= -f2-)"
    [ -n "$url" ] || die "$MIGRATE_URL_VAR is not set in $ENV_FILE"
    compose run --rm --no-deps -e "DATABASE_URL=$url" "$SERVICE" npm run migrate >>"$LOG" 2>&1 || die "the migrations failed; the old API is still running and was not touched"
    log "giving the application login its rights on the tables"
    compose run --rm --no-deps -e "DATABASE_URL=$url" "$SERVICE" npm run grants >>"$LOG" 2>&1 || die "applying the database permissions failed (the migrations are done); the old API is still running and was not touched. Fix the cause shown in the log, then run: 9jaride-deploy grants"
  fi

  log "switching the API to $version"
  compose up -d --no-build --no-deps "$SERVICE" >/dev/null
  if wait_healthy; then
    [ "$current" != unknown ] && echo "$current" > "$PREV_STATE"
    echo "$version" > "$STATE"
    log "OK: $version is live and healthy"
    prune_images
    return 0
  fi

  log "the new version did NOT become healthy within ${HEALTH_WINDOW}s; putting the previous image back"
  compose logs --tail 25 "$SERVICE" 2>&1 | sed -E 's#(postgres(ql)?://)[^@ ]*@#\1***@#g' >>"$LOG" || true
  if image_exists "before-$version"; then
    start_image "before-$version"
    wait_healthy && log "ROLLED BACK: the previous image is running and healthy" || log "WARNING: rollback started but /health is not answering: look at the server now"
  else log "WARNING: no previous image to put back"; fi
  exit 1
}

cmd_rollback() {
  exec 9>"$APP_DIR/.deploy.lock"; flock -n 9 || die "another deploy is running"
  local target="${1:-$(cat "$PREV_STATE" 2>/dev/null || true)}"
  [ -n "$target" ] || die "no previous version is recorded: name one, for example: rollback v1.3.2"
  [[ "$target" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "give a release like v1.3.2"
  image_exists "$target" || die "the image for $target is no longer on this server (kept: $(docker images "$IMAGE_REPO" --format '{{.Tag}}' | grep '^v' | tr '\n' ' '))"
  local was; was="$(current_version)"
  log "rollback to $target (running now: $was). The database is NOT rolled back; see docs/RELEASE_AND_ROLLBACK.md"
  start_image "$target"
  if wait_healthy; then echo "$was" > "$PREV_STATE"; echo "$target" > "$STATE"; log "OK: $target is live and healthy"
  else log "FAILED: $target did not become healthy"; exit 1; fi
}

# Gives the application login its rights on the tables, as the migrator role. Safe to repeat; changes no data. Use it after a release that added tables
# without this step (an older version of this tool did not run it), or whenever the API logs "permission denied for table".
cmd_grants() {
  exec 9>"$APP_DIR/.deploy.lock"; flock -n 9 || die "another deploy is running"
  local url; url="$(grep -E "^$MIGRATE_URL_VAR=" "$ENV_FILE" | head -1 | cut -d= -f2-)"
  [ -n "$url" ] || die "$MIGRATE_URL_VAR is not set in $ENV_FILE"
  log "applying the database permissions as the migrator role"
  compose run --rm --no-deps -e "DATABASE_URL=$url" "$SERVICE" npm run grants >>"$LOG" 2>&1 || die "applying the permissions failed: see $LOG"
  log "OK: the application login has the rights it needs"
}

cmd_status() {
  echo "deployed version : $(current_version)"
  echo "previous version : $(cat "$PREV_STATE" 2>/dev/null || echo none)"
  echo "images on server : $(docker images "$IMAGE_REPO" --format '{{.Tag}}' | grep -E '^v|^before' | sort -V | tr '\n' ' ')"
  if healthy_once; then echo "health           : OK"; else echo "health           : NOT ANSWERING"; fi
  echo "last log lines   :"; tail -n 6 "$LOG" | sed 's/^/  /'
}

case "${1:-}" in
  deploy) shift; cmd_deploy "$@" ;;
  rollback) shift; cmd_rollback "$@" ;;
  status) cmd_status ;;
  grants) cmd_grants ;;
  *) echo "usage: $(basename "$0") deploy vX.Y.Z [--with-migrations|--no-migrations] | rollback [vX.Y.Z] | status | grants   (add --dry-run to deploy to only check)" >&2; exit 2 ;;
esac
