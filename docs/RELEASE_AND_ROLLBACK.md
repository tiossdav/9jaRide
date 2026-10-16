# Releasing to production, and taking a release back

Written for the owner. Production is only ever changed by **you**, by running one command on the server. Nothing in GitHub can deploy, and no key to the
server is stored in GitHub.

## The road a change takes

```
your PC  ->  develop  ->  staging  ->  main  ->  tag v1.2.0  ->  you run the deploy on the server
              (tests)     (Render, test     (the release)         (checks, backup, build, switch,
                           copy to try it)                         health check, auto rollback)
```
Every arrow after "your PC" is a pull request. The only pull requests GitHub accepts into `staging` come from `develop`, and into `main` from `staging` (the
`branch-flow` check fails otherwise).

## Making a release (about 5 minutes)

1. Try the change on staging (Render). It should work there first.
2. Open a pull request from `staging` into `main`. Wait for all checks green, then **Merge pull request**.
3. Create the release: on GitHub open **Releases**, **Draft a new release**, click **Choose a tag**, type the next number (for example `v0.1.1`), choose **Create new tag**, target **main**,
   click **Generate release notes**, then **Publish release**. The `release` check runs: it confirms the tag is on `main`, its checks passed, and the image builds.
   Wait until it is green.
4. On the server (your SSH session), look before you leap:
   ```
   sudo 9jaride-deploy deploy v0.1.1 --dry-run
   ```
   It says whether the release would be accepted and whether it changes the database. It changes nothing.
5. Deploy it:
   ```
   sudo 9jaride-deploy deploy v0.1.1                      # a release with no database change
   sudo 9jaride-deploy deploy v0.1.1 --with-migrations    # a release that adds database migrations (it tells you when this is needed)
   ```

What the deploy does, and stops at the first problem: accepts only a tag on `main`; refuses if the release changes the database and you did not say so; takes a
database backup and stops if the backup fails; builds exactly that tag; replaces the API container; waits for `/health` to answer three times in a row within
90 seconds; **if it does not, puts the previous version back by itself** and ends with an error. About 20 to 60 seconds of the API restarting; the apps retry.

## Taking a release back

```
sudo 9jaride-deploy rollback            # back to the previous version
sudo 9jaride-deploy rollback v0.1.0     # back to a named version still kept on the server (the last five are kept)
sudo 9jaride-deploy status              # what is running, what was before, health, the last lines of the log
```
A rollback takes about a minute and needs no internet.

**The database is not rolled back.** That is on purpose. It is safe because migrations only ever *add* things (expand, then later contract; see
`docs/CI_CD.md` section 5), so the previous version still works with the newer database. The pull-request check `migration-lint` stops a migration that drops
or renames something unless a person has written `-- contract: approved <reason>` in it. If a migration itself is bad: do not roll back blindly; ship a fix,
or restore the pre-deploy backup (`/root/db-backups/pre-deploy/`), which loses everything written since.

## Rules

* Never run `update.sh` once this is in use: it builds whatever is on `main` without these checks.
* Only the owner deploys. If someone else must, give them the SSH key knowing it is the key to production.
* Every deploy and rollback is written to `/var/log/9jaride-deploy.log` (who, when, what, result).
* The admin portal and the website are static files and are copied separately (see the site and admin deploy notes); this tool deploys the API.

## Installing it on the server (once)

1. Copy `ops/deploy/9jaride-deploy.sh` to `/usr/local/sbin/9jaride-deploy` (mode 750, root) and `ops/deploy/deploy.conf.example` to `/etc/9jaride/deploy.conf` (mode 600).
2. `9jaride-deploy status` should print a version of `unknown`, the images, and `health: OK`.
3. The first real deploy says the running version is not recorded: check the database is current, then use `--with-migrations` or `--no-migrations`.

## Tested before it was trusted

The script was run on the production server against a throwaway copy (its own folder, database and port), and passed: refuses a name that is not a release, a tag that does not exist,
a tag that is not on `main`, a release with database changes without the flag, and re-deploying the running version; deploys a good release; automatically rolls back a release
whose API exits at start (health failed, the previous version came back healthy); manual rollback; and the dry run.
