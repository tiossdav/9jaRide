# Deploying 9jaRide to a Hostinger KVM 2 server

Written for someone who is comfortable pasting commands but is not a server administrator. Do the steps in order. Where a step
says STOP, do not carry on until the check passes.

What you end up with, on one server:

```
https://admin.yourdomain.com   the admin portal
https://api.yourdomain.com     the API the apps talk to
```
behind HTTPS (Caddy gets and renews the certificates), with Postgres/PostGIS and the cache running in Docker with their data on
the server's disk.

> The Docker files in this folder were checked for syntax but have not yet been built on a real server. Expect to fix a small
> thing or two the first time; the checks in step 7 tell you what.

---

## 0. Before you start

1. **Two domain names** (or subdomains) for the API and the admin portal, for example `api.9jaride.com` and `admin.9jaride.com`.
   In your DNS (Hostinger hPanel, Domains, DNS Zone) add an **A record** for each pointing at the server's IP address.
   Wait until `nslookup api.9jaride.com` shows the server's IP.
2. **An SSH key**, so you (and Claude) never type a password:
   - On your PC (PowerShell): `ssh-keygen -t ed25519 -f $HOME\.ssh\hostinger`  (press Enter for no passphrase, or set one)
   - Open `$HOME\.ssh\hostinger.pub`, copy the line. In hPanel, VPS, Settings, **SSH keys**, add it to the server.
3. Check you can log in: `ssh -i $HOME\.ssh\hostinger root@SERVER_IP`. If this works you are in. (`exit` to leave.)

## 1. Look at what is already on the server (changes nothing)

Run these one at a time and keep the output:

```bash
cat /etc/os-release | head -3           # which Linux
df -h /                                 # disk space left
free -m                                 # memory
uptime
ss -tlnp                                # what is listening, and on which ports (look for 80, 443, 3000, 5432, 6379)
systemctl list-units --type=service --state=running | head -40
docker ps -a 2>/dev/null                # containers, if Docker is there
ls -la /var/www /opt /srv /home 2>/dev/null
ls /etc/nginx/sites-enabled /etc/apache2/sites-enabled /etc/caddy 2>/dev/null
crontab -l; ls /etc/cron.d
ls /var/lib/mysql /var/lib/postgresql 2>/dev/null | head      # databases
```

Write down: **who uses port 80/443** (nginx? apache? a control panel?), **where the website's files are**, and **which databases exist**.

## 2. Back up everything the former developer left (do this BEFORE any change)

```bash
mkdir -p /root/backup-$(date +%F) && cd /root/backup-$(date +%F)
tar czf website-files.tgz /var/www /srv /opt 2>/dev/null
tar czf web-config.tgz /etc/nginx /etc/apache2 /etc/caddy /etc/letsencrypt 2>/dev/null
# databases, whichever exist:
mysqldump --all-databases > mysql-all.sql 2>/dev/null
sudo -u postgres pg_dumpall > postgres-all.sql 2>/dev/null
ls -lh
```
Then copy the folder to your PC (PowerShell):
`scp -i $HOME\.ssh\hostinger -r root@SERVER_IP:/root/backup-* C:\Backups\hostinger\`

**STOP** until the backup is on your PC and the files are not empty.

## 3. If the old website uses ports 80/443

Only one program can own ports 80 and 443. Choose one:

- **A. The old site goes (or moves to another server).** Stop it: `systemctl stop nginx apache2` (whichever runs) and
  `systemctl disable ...`. Then this guide works as written.
- **B. The old site stays on the same server.** Keep its web server on 80/443 and let it forward the two new names to 9jaRide:
  change `ports` of the `web` service in `docker-compose.yml` to `"8080:80"` (and drop the Caddy HTTPS part), then add a
  reverse-proxy block for `api.` and `admin.` in the old nginx pointing at `127.0.0.1:8080`. Ask Claude to write it from the
  output of step 1; it depends on what is there.

## 4. Install Docker (skip if `docker --version` already works)

```bash
curl -fsSL https://get.docker.com | sh
docker --version && docker compose version
```

Basic safety (once):
```bash
apt-get update && apt-get -y install ufw fail2ban unattended-upgrades
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```
(Docker bypasses ufw for published ports, which is why only `web` publishes ports in `docker-compose.yml`; the database and cache
are not reachable from the internet.)

## 5. Get the code onto the server

On your PC first: commit and push your latest work to GitHub (`git push`). Then on the server:

```bash
cd /opt && git clone https://github.com/tiossdav/9jaRide.git
cd 9jaRide/deploy/hostinger
```
If the repository is private, use a GitHub **deploy key** (Settings, Deploy keys) or a fine-grained token with read access.

## 6. Configure and start

```bash
cp .env.example .env
nano .env
```
Fill in:
- `ADMIN_DOMAIN`, `API_DOMAIN`: your two names.
- `POSTGRES_PASSWORD`, `JWT_SECRET`: long random values. Make them with
  `openssl rand -base64 48`.
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` (12+ characters): the first admin login.
- `OTP_MODE=test` keeps the sign-in code 0000. **Anyone who knows your address can then create accounts.** Fine for a closed test;
  switch to `live` and set `TERMII_API_KEY` (and `TERMII_SENDER_ID`) so codes are sent as text messages through Termii.
- Maps: `MAPBOX_ACCESS_TOKEN` (server token for place search, addresses and routes) and `VITE_GOOGLE_MAPS_KEY` (a Google Maps browser key for the admin live map, restricted to the admin site's address and the Maps JavaScript API).
  `MAPS_PROVIDER` can stay empty (Mapbox is used when its token is set); `GOOGLE_MAPS_API_KEY` is only needed if you later choose Google.
- Payments: `PAYSTACK_SECRET_KEY` (a `sk_test_` key until a payment has been proven, then `sk_live_`), `PUBLIC_API_URL` (your API address), and in the
  Paystack dashboard set the webhook URL to `https://<API_DOMAIN>/webhooks/paystack`.
- Optional: `FIREBASE_SERVICE_ACCOUNT` (the whole JSON on one line, for push notifications).

Never commit `.env`. Then:

```bash
docker compose --env-file .env up -d --build
docker compose ps
docker compose logs -f api        # Ctrl+C to leave
```
The first build takes several minutes. The API runs the database migrations, creates the first admin and the starting fares by itself.

## 7. Checks (all must pass)

On the server:
```bash
docker compose ps                                   # postgres, valkey, api, web: all "running" / "healthy"
curl -s http://localhost:3000/health || docker compose exec api wget -qO- http://localhost:3000/health   # {"ok":true}
docker compose logs --tail=50 api | grep -i "error"  # nothing alarming (a Paystack/Firebase "not configured" line is expected if you left them empty)
docker compose exec postgres psql -U jaride -d jaride -c "select count(*) from staff_users;"   # 1
docker compose exec postgres psql -U jaride -d jaride -c "select name, applied_at from schema_migrations order by 1 desc limit 3;" 2>/dev/null
```
From your PC / phone browser:
1. `https://api.yourdomain.com/health` shows `{"ok":true}` with a padlock (valid certificate).
2. `https://admin.yourdomain.com` loads; sign in with the bootstrap email and password.
3. In the admin portal: **Setup, Operating Area** lists Lagos (add your city if testing elsewhere); **Setup, Trip Fees** shows fares; **Team**: create a second admin (changes need a second admin to approve).
4. Sign in on the rider app (below) and the driver app; book a test ride end to end.

Common problems:
- *Certificate not issued*: the DNS A records are not pointing at the server yet, or port 80/443 is taken (step 3). `docker compose logs web`.
- *Admin portal says it cannot reach the server / CORS*: `ADMIN_DOMAIN` in `.env` must be exactly the address in the browser, then `docker compose up -d --build`.
- *API restarts again and again*: `docker compose logs api` (usually a wrong or short `JWT_SECRET`, or a missing `ADMIN_BOOTSTRAP_*`).

## 8. Point the apps at the server

Rebuild both apps with the API address (they are built per server):
```
cd android
./gradlew :driver:assembleDebug :rider:assembleDebug -PdemoMode=false -PapiBase=https://api.yourdomain.com
```
APKs: `android/driver/build/outputs/apk/debug/` and `android/rider/build/outputs/apk/debug/`. Put the Google Maps key in
`android/local.properties` (`googleMapsKey=...`) first, as on your PC. Push notifications need the Firebase service account on the
server (step 6) and the `google-services.json` the apps were built with.

## 9. Keeping it healthy

- **Update to new code:** `cd /opt/9jaRide && git pull && cd deploy/hostinger && docker compose --env-file .env up -d --build`
- **Nightly database backup** (add with `crontab -e`):
  `0 2 * * * docker compose -f /opt/9jaRide/deploy/hostinger/docker-compose.yml exec -T postgres pg_dump -U jaride jaride | gzip > /root/db-$(date +\%F).sql.gz`
  Copy these off the server regularly (the server dying must not lose your data). Hostinger's snapshot (hPanel, VPS, Backups) is a second layer.
- **Logs:** `docker compose logs --tail=100 api`
- **Disk:** `df -h` now and then; uploads live in the `uploads` volume.
- **Rollback:** `git checkout <earlier commit>` then the same `up -d --build`. The database keeps its data. A migration that already
  ran is not undone, so restore the backup if a release changed the database badly.
