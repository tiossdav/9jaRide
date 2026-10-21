# Backups: design, setup, restore drill

> **Superseded in the parts that matter (13 Oct 2026): the database, the uploaded files and the backup now live in Neon. Read [NEON.md](NEON.md) first.** The owner decided on Neon only, with no Backblaze B2 and no separate object storage. What is still true here: the thinking about what a backup must cover and the restore drill (section 6), the recovery objectives, and the secret-handling checklist. What is **not** going ahead: the Backblaze B2 account, bucket and keys (sections 3 and 4) and the off-site upload. The nightly dump of Neon that runs today is `ops/neon/nightly-dump.sh` (see NEON.md). Things this document says are not backed up (`.env`, the compose file, recordings) are covered in NEON.md section 1.

Status: **prepared and tested against a scratch database; nothing is installed on the server yet.** Files: [ops/backup/backup.sh](../ops/backup/backup.sh), [ops/backup/restore-test.sh](../ops/backup/restore-test.sh), [ops/backup/backup.env.example](../ops/backup/backup.env.example).

## 1. What exists today (read-only check of the live server, 13 Oct 2026)

| Item | Finding |
|---|---|
| Database dump | Cron at 02:00 UTC: `pg_dump ... | gzip > /root/db-backups/9jaride-DATE.sql.gz`, files older than 14 days deleted (`find -mtime +14 -delete`). Files are present and recent (about 55 KB each). |
| Off-site copy | **None.** Same disk as the database. |
| Encryption | **None.** Plain SQL, readable by anyone with root. |
| Uploads (`hostinger_uploads`, about 1 MB) and recordings (`hostinger_recordings`) | **Not backed up.** A database dump does not contain them: `FILE_STORAGE` is local disk, and the files sit in Docker volumes. |
| `.env`, compose file, nginx vhosts | **Not backed up.** `.env` contains `RECORDINGS_ENCRYPTION_KEY`; recordings are AES-256-GCM ciphertext, so **losing the key loses every recording even if the files survive.** |
| Failure reporting | None. A failed dump is noticed only if someone looks. |
| Restore test | Never done. |
| Deploy folder | `deploy/` is excluded from git (`.git/info/exclude`) and is untracked on the server too: the server holds the only copy of the production compose file. It is included in the config archive below. |

Correction to the earlier risk table: retention is not absent (14 days, local); the real gaps are off-site, encryption, files, key, alerting and testing.

## 2. Design

```
server (nightly, 02:30 UTC)                                   Backblaze B2 (private bucket)
 pg_dump -Fc ──check──► age (public key) ─┐
 tar uploads volume ───► age ─────────────┼─► rclone copy ─► daily|weekly|monthly/<UTC stamp>/
 tar recordings volume ► age ─────────────┤        └─► rclone check (size+hash) ─► status file + ping
 tar config + .env ────► age ─────────────┘
```

* **Encrypted before upload, with a public key.** `age` encrypts to a public key kept on the server. The private key never touches the server, so someone who gets root on the server (or the B2 account) still cannot read the backups, and cannot decrypt old ones either.
* **Checked before encryption.** The dump must be at least `MIN_DUMP_BYTES`, must be readable by `pg_restore --list` and must contain the `ledger_entries` data section. File archives must be readable by `tar -t`. Any failure is a failed backup.
* **Checked after upload.** `rclone check` compares the stored copy with the local encrypted files.
* **Plaintext is short-lived.** Written in a private (`umask 077`) temp folder, overwritten with `shred` and deleted, also on failure.
* **Separate pieces:** database, each file volume, and config are separate files, so a damaged one does not block restoring the others.

### What is and is not covered

| Covered | Not covered, and why |
|---|---|
| PostgreSQL (all tables, triggers, functions, extensions list) | **Valkey/Redis:** holds only live driver positions, offers and locks (`backend/src/dispatch/dispatch.types.ts`). It rebuilds itself within a minute of drivers pinging. Not worth backing up. |
| Uploaded documents (`/uploads`) and recordings (`/recordings`) | Source code (in GitHub). |
| `deploy/` folder, nginx vhosts, `.env` (secrets, recording key), the backup config itself | TLS certificates (Let's Encrypt reissues them). The website files (`/var/www/...`, rebuilt from `website-next/`). |

### Recovery objectives (be honest about them)

* **RPO (data you can lose): up to 24 hours** with nightly dumps. Money records created after the last dump are lost, but Paystack's own records allow re-reconciling payments. If 24 h is too much, add continuous WAL archiving (WAL-G or pgBackRest to the same bucket): RPO drops to minutes. That is a second stage; do it before real money volume grows, or move to a managed database with point-in-time recovery (see [PRODUCTION_PLAN.md](PRODUCTION_PLAN.md)).
* **RTO (time to be back):** about 1 hour for a database-only restore on a new server, once the drill below has been done once.

## 3. Backblaze B2: evaluation

Pricing read from backblaze.com/cloud-storage/pricing on 13 Oct 2026 (re-check before buying):

* Storage from **US$6.95 per TB-month**; the first **10 GB are free**; billed per byte-hour.
* Downloads free up to 3 times your average monthly storage, then $0.01/GB.
* API calls: classes A, B and C free for pay-as-you-go; class D $0.004 per 10,000 (first 2,500 per day free).
* No minimum file size or minimum storage duration is stated on the pricing page.

Your data is tiny today (database 23 MB, uploads about 1 MB), so the first months **cost nothing** (inside the free 10 GB). Even at 50 GB of backups, expect well under US$1 a month.

Compatibility: B2 has an **S3-compatible API**, which `rclone` speaks; the scripts use only plain `copy`, `check`, `lsf`, `delete`. There is no lock-in: pointing `BACKUP_REMOTE` at any other S3 service (Wasabi, Cloudflare R2, DigitalOcean Spaces, AWS S3) is a config change. B2 is a sound choice for this: cheap, independent from Hostinger (a provider outage or account problem at Hostinger cannot also take the backups), and supports per-bucket application keys.

Not verified from the pricing page, to confirm in Backblaze's documentation when you create the account: lifecycle-rule syntax, Object Lock availability on your plan, S3 key capability names, and the exact S3 endpoint for your region. Choose a region geographically separate from the Hostinger server (an EU region is fine).

## 4. Credentials and permissions to create (needs you; I cannot do these)

Do not give me any of these values. Create them yourself and put them only in `/etc/9jaride/backup.env` (mode 600, root).

1. **Backblaze account** (enable two-factor authentication; use an email/phone that is not only on this server).
2. **One private bucket**, e.g. `9jaride-backups-<random>`. Default encryption: on (server-side encryption as a second layer; the real protection is `age`). Public access: **never**.
3. **Backup writer key** ("application key"): restricted to *that bucket only*, capabilities **listFiles, readFiles, writeFiles**, and **not deleteFiles**. Without delete rights, an attacker with the server's key cannot erase your history. Old backups are expired by *bucket lifecycle rules* (set "keep only the last version" and delete files under `daily/` after 15 days, `weekly/` after 60, `monthly/` after 370), so retention is enforced by Backblaze, not by the server. (If you prefer script-enforced pruning, grant deleteFiles; the trade-off is that a compromised server could delete backups.)
4. **Restore key** (read-only: listFiles, readFiles), used only for the restore drill on your own PC.
5. **age key pair**, made on your PC (not the server):
   `age-keygen -o 9jaride-backup.key` prints the public key (starts `age1...`). Put the **public** key in `AGE_RECIPIENTS`. Store `9jaride-backup.key` in your password manager **and** print/save a second copy offline. **If this key is lost, every backup is unreadable.** Consider adding a second recipient (a co-founder's or accountant's key): `AGE_RECIPIENTS="age1abc... age1def..."`.
6. **Monitoring:** a free healthchecks.io (or similar) check with a 26-hour period and your phone/email as the alert; put its ping URL in `HEALTHCHECK_URL`. Optional: `ALERT_WEBHOOK_URL` for a Slack/Discord message.
7. **Packages on the server:** `apt-get install -y age rclone` (the repo versions are old; the vendor binaries are fine too).

## 5. Install on the server (after you approve; takes about 15 minutes)

```bash
install -d -m 700 /etc/9jaride /var/lib/9jaride-backup
install -m 755 /opt/9jaride/ops/backup/backup.sh /usr/local/sbin/9jaride-backup
install -m 600 /dev/null /etc/9jaride/backup.env          # then edit it from backup.env.example
/usr/local/sbin/9jaride-backup --dry-run                  # makes encrypted files locally, uploads nothing
/usr/local/sbin/9jaride-backup                            # first real run; watch the log
echo '30 2 * * * root /usr/local/sbin/9jaride-backup >/dev/null 2>&1' > /etc/cron.d/9jaride-backup
```
Keep the existing 02:00 local dump running for a few weeks as a second layer; remove it only after two successful restore drills.

## 6. Restore drill (do it once at setup, then every quarter and after any major change)

On **your PC (or a throwaway VPS)**, never on production. Needs Docker, `rclone`, `age`.

1. Put the read-only B2 settings in `restore.env` (same `RCLONE_CONFIG_OFFSITE_*` lines and `BACKUP_REMOTE`, nothing else).
2. `AGE_IDENTITY=~/9jaride-backup.key RESTORE_ENV=./restore.env ./ops/backup/restore-test.sh`
   (add `daily/20261014T023000Z` to restore a specific backup).
3. The script downloads, verifies hashes, decrypts, restores into a throwaway PostGIS container that has **no network** and no published ports, and checks: hashes, backup age, `pg_restore` errors, newest migration, **ledger sums to zero** (overall and per transaction), append-only triggers present, PostGIS present, archives readable, `.env` present in the config archive. It prints `RESULT: n passed, 0 failed` and deletes everything it made.
4. Write the date and result in a log you keep. A backup that has never been restored is not a backup.

### Real recovery (disaster) outline
1. New server with Docker; `git clone`; restore `deploy/` and `.env` from the `config-*.age` archive (this gives back every secret, including the recordings key).
2. Start only `postgres`; `pg_restore -d jaride --no-owner` the decrypted dump; if the role design in [DB_ROLES.md](DB_ROLES.md) is in use, run its grants script.
3. Restore the file archives into the `uploads` and `recordings` volumes (`tar -xf - -C /data`).
4. Start `valkey` and `api`; check `/health`; run a reconciliation. Point DNS at the new server.

## 7. Failure reporting procedure

* Every run ends in `/var/lib/9jaride-backup/last-status.json` and `/var/log/9jaride-backup.log` (no secrets are written there).
* **Failure** (dump too small or unreadable, upload mismatch, any command error): the script pings `HEALTHCHECK_URL/fail` and posts to `ALERT_WEBHOOK_URL`.
* **Silence** (cron stopped, server down, disk full before start): the monitoring service alerts when the expected ping does not arrive within 26 hours. This is the important one; a script cannot report its own absence.
* **On an alert:** read the log tail (`tail -50 /var/log/9jaride-backup.log`), fix the cause, run the script by hand, confirm `"ok":true`. If more than 48 hours pass without a good backup, treat it as an incident.
* **Quarterly:** restore drill; check B2 shows the expected daily/weekly/monthly folders; check bucket cost.

## 8. Secret handling checklist

* No credential is in the repository, in script arguments, in `docker compose` files, or printed. `backup.sh` refuses to run if `backup.env` is not mode 600, never uses `set -x`, and passes rclone output through a filter.
* The server holds only the *public* age key and a bucket-limited, delete-less B2 key. The restore key and private key live on your side.
* Rotate the B2 keys if the server is ever compromised; old backups stay readable only with your private key.

## 9. What I tested (13 Oct 2026, scratch containers only)

See section "Test results" at the end of this file.

## Test results (13 Oct 2026, scratch containers only; no production access)

Environment: Linux container with `age`, `rclone`, `pg_dump` 16; source database `jaride_roletest` (532 users, 172 rides, 188 ledger entries, partitioned location table); a Docker volume with two files; a local folder standing in for B2 (the rclone remote type is the only difference from the real thing).

* **Backup:** exit 0 in 9-16 s; five files produced and uploaded (database, uploads volume, configuration, hash manifest, JSON manifest); `rclone check` reported 0 differences; `last-status.json` written; the log contained no secrets (searched).
* **Restore test:** `RESULT: 11 passed, 0 failed`: hashes match, dump decrypts, `pg_restore` clean (including the partitioned table), schema at the newest migration, ledger sums to 0 overall and per transaction, append-only triggers and PostGIS present, uploads archive readable, `.env` in the config archive. The throwaway PostGIS container has no network and is removed afterwards.
* **Negative test:** one byte of the stored database file was changed. The restore test reported `hash mismatch: the stored copy is damaged`, the decryption refused the file (age authenticates), and the script exited non-zero.
* **Bugs found and fixed by testing:** the table-of-contents file was being uploaded unencrypted (it lists table names, no data) and is now wiped before upload; the restore test exited silently when a retention folder did not exist yet; Windows line endings broke `set -o pipefail` (all scripts are LF now, and `.gitattributes` enforces it); a startup race in the throwaway database.
* **Not tested:** real Backblaze B2 (needs your account); the `docker compose exec` database mode used on the server (the tests used the TCP mode, which is also what a managed database would need); `healthchecks.io` pings; a restore of the actual production data.
