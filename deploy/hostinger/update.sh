#!/bin/sh
# Pull the latest code from GitHub and rebuild the admin portal AND the website, on the server. Run: /opt/9jaride/update.sh
#
# The API is NOT restarted from here when the release tool (9jaride-deploy) is installed: the tool takes a backup, runs the migrations and the database
# permissions, waits for a healthy answer and puts the old version back if there is none. This script does none of that and builds whatever is on main.
# On a server without the tool (an old setup) it still restarts the API the old way.
set -e
cd /opt/9jaride
git fetch --depth 1 origin main
git reset --hard FETCH_HEAD
git clean -fdq backend admin website-next
MAPKEY=$(grep "^VITE_MAPBOX_TOKEN=" /opt/9jaride/deploy/hostinger/.env | cut -d= -f2-)
docker run --rm -v /opt/9jaride/admin:/a -w /a -e VITE_API_BASE=https://api.9jaridepro.com -e VITE_MAPBOX_TOKEN="$MAPKEY" node:22-alpine sh -c "npm ci --no-audit --no-fund && npm run build"
# Swap the finished build in with two renames, so a visitor never meets a half-empty folder while the files are being copied.
rm -rf /var/www/9jaride-admin.new
cp -r /opt/9jaride/admin/dist /var/www/9jaride-admin.new
rm -rf /var/www/9jaride-admin.old
[ -d /var/www/9jaride-admin ] && mv /var/www/9jaride-admin /var/www/9jaride-admin.old
mv /var/www/9jaride-admin.new /var/www/9jaride-admin
rm -rf /var/www/9jaride-admin.old /opt/9jaride/admin/dist /opt/9jaride/admin/node_modules
# The website is a static export (website-next/out), built the same way and swapped in the same way, so the site and the API change together and nothing is
# built or copied from a laptop. A glibc image (not alpine) because Next.js and Tailwind use native build tools. It needs about 2 GB of free memory while it builds.
docker run --rm -v /opt/9jaride/website-next:/w -w /w -e NEXT_PUBLIC_API_BASE=https://api.9jaridepro.com node:22-bookworm-slim sh -c "npm ci --no-audit --no-fund && npm run build"
rm -rf /var/www/9jaride-site.new
cp -r /opt/9jaride/website-next/out /var/www/9jaride-site.new
rm -rf /var/www/9jaride-site.old
[ -d /var/www/9jaride-site ] && mv /var/www/9jaride-site /var/www/9jaride-site.old
mv /var/www/9jaride-site.new /var/www/9jaride-site
# the previous copy stays in /var/www/9jaride-site.old until the next update: put it back with  mv /var/www/9jaride-site /var/www/9jaride-site.bad && mv /var/www/9jaride-site.old /var/www/9jaride-site
rm -rf /opt/9jaride/website-next/out /opt/9jaride/website-next/node_modules /opt/9jaride/website-next/.next
if command -v 9jaride-deploy >/dev/null 2>&1; then
  echo "The admin portal and the website are updated. The API was left alone: deploy it with  9jaride-deploy deploy vX.Y.Z"
else
  # Only the services that run today. Naming them keeps the old local Postgres (rollback copy from before Neon) from being started by a deploy.
  cd deploy/hostinger && docker compose --env-file .env up -d --build api valkey
fi
echo "now at: $(git -C /opt/9jaride log --oneline -1)"
