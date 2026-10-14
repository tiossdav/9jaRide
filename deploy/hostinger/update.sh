#!/bin/sh
# Pull the latest code from GitHub, rebuild the admin portal and restart the API. Run: /opt/9jaride/update.sh
set -e
cd /opt/9jaride
git fetch --depth 1 origin main
git reset --hard FETCH_HEAD
git clean -fdq backend admin
MAPKEY=$(grep "^VITE_MAPBOX_TOKEN=" /opt/9jaride/deploy/hostinger/.env | cut -d= -f2-)
docker run --rm -v /opt/9jaride/admin:/a -w /a -e VITE_API_BASE=https://api.9jaridepro.com -e VITE_MAPBOX_TOKEN="$MAPKEY" node:20-alpine sh -c "npm ci --no-audit --no-fund && npm run build"
rm -rf /var/www/9jaride-admin/* && cp -r /opt/9jaride/admin/dist/* /var/www/9jaride-admin/
rm -rf /opt/9jaride/admin/dist /opt/9jaride/admin/node_modules
# Only the services that run today. Naming them keeps the old local Postgres (rollback copy from before Neon) from being started by a deploy.
cd deploy/hostinger && docker compose --env-file .env up -d --build api valkey
echo "now running: $(git -C /opt/9jaride log --oneline -1)"
