#!/bin/sh
# Builds the admin portal and the public website ON THE SERVER from the code in the checkout, and puts them where nginx serves them.
# Nothing is built on your own computer and nothing is copied over from it: push to GitHub, then run this on the server.
#
#   /opt/9jaride/deploy/hostinger/build-sites.sh            pulls the main branch, then builds the admin portal and the website
#   BRANCH=develop /opt/9jaride/deploy/hostinger/build-sites.sh      pulls another branch (for trying something on a test server)
#   /opt/9jaride/deploy/hostinger/build-sites.sh --no-pull   builds what is already checked out
#
# It does not touch the API. The API is updated with the release tool (docs/RELEASE_AND_ROLLBACK.md) or `docker compose up -d --build api`.
# The builds run inside a throw-away Node container, so Node does not have to be installed on the server.
# Needs: Docker, a checkout in /opt/9jaride, a .env beside docker-compose.yml with API_DOMAIN, and the folders from "Once only" below.
#
# Once only, on the server:
#   sudo mkdir -p /var/www/9jaride-admin /var/www/9jaride-site && sudo chown -R "$USER": /var/www
# (the swap below renames folders inside /var/www, which needs the folder to be yours; it holds nothing but these two sites)
set -eu

APP="${APP_DIR:-/opt/9jaride}"
ENV_FILE="${ENV_FILE:-$APP/deploy/hostinger/.env}"
BRANCH="${BRANCH:-main}"
WWW="${WWW_DIR:-/var/www}"
NODE_IMAGE="${NODE_IMAGE:-node:22-alpine}"

[ -f "$ENV_FILE" ] || { echo "cannot find $ENV_FILE" >&2; exit 1; }
# one setting from the .env file, without running the file as a script
setting() { grep "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed 's/^"\(.*\)"$/\1/'; }
API_DOMAIN="$(setting API_DOMAIN)"
[ -n "$API_DOMAIN" ] || { echo "API_DOMAIN is empty in $ENV_FILE" >&2; exit 1; }
API_BASE="https://$API_DOMAIN"

cd "$APP"
if [ "${1:-}" != "--no-pull" ]; then
  git fetch --depth 1 origin "$BRANCH"
  git reset --hard FETCH_HEAD
fi
echo "building from: $(git log --oneline -1)"

# Runs a build in a Node container as YOU (so the files it leaves are not owned by root); the cache goes to /tmp inside the container.
build() { # folder, then KEY=VALUE settings
  dir="$1"; shift
  envs=""
  for kv in "$@"; do envs="$envs -e $kv"; done
  # shellcheck disable=SC2086
  docker run --rm --user "$(id -u):$(id -g)" -v "$APP/$dir:/a" -w /a -e HOME=/tmp -e npm_config_cache=/tmp/.npm $envs "$NODE_IMAGE" \
    sh -c "npm ci --no-audit --no-fund && npm run build"
}

# Puts a finished folder in place with two renames, so a visitor never meets a half-copied site.
swap() { # built folder, served folder
  rm -rf "$2.new" "$2.old"
  cp -r "$1" "$2.new"
  [ -d "$2" ] && mv "$2" "$2.old"
  mv "$2.new" "$2"
  rm -rf "$2.old"
}

echo "== admin portal"
build admin "VITE_API_BASE=$API_BASE" "VITE_GOOGLE_MAPS_KEY=$(setting VITE_GOOGLE_MAPS_KEY)" "VITE_GOOGLE_MAP_ID=$(setting VITE_GOOGLE_MAP_ID)" "VITE_SENTRY_DSN=$(setting VITE_SENTRY_DSN)"
swap "$APP/admin/dist" "$WWW/9jaride-admin"

echo "== website"
build website-next "NEXT_PUBLIC_API_BASE=$API_BASE" "NEXT_PUBLIC_SENTRY_DSN=$(setting NEXT_PUBLIC_SENTRY_DSN)"
swap "$APP/website-next/out" "$WWW/9jaride-site"

# the build folders and downloaded packages are not needed once the sites are in place
rm -rf "$APP/admin/dist" "$APP/admin/node_modules" "$APP/website-next/out" "$APP/website-next/.next" "$APP/website-next/node_modules"
echo "done: admin at $WWW/9jaride-admin, website at $WWW/9jaride-site ($(git log --oneline -1))"
