# Quick release: to staging and to production in about 5 minutes each

The slow part used to be three pull requests in a row (feature, develop to staging, staging to main), each re-running the same 3 to 10 minutes of tests. Now the tests run **once**, on `develop`, and the later steps are one button each. The safety is the same: nothing reaches staging or production unless that exact commit passed the checks, and production is still deployed by you on the server.

## Day to day

1. **Get the change onto `develop`.**
   - Normal: open a pull request into `develop`, wait for green (about 3 minutes now: the test jobs run side by side), merge.
   - In a hurry, working alone: commit straight to `develop` (`git push origin develop`). The same tests run on the push.
2. **To staging (about 3 to 4 minutes):** GitHub > Actions > **promote** > Run workflow > target **staging**. It moves `staging` forward to the newest `develop` commit once the checks are green; Render redeploys staging by itself.
   - **Demo in a hurry:** tick **skip_checks** and it moves immediately (staging only; it says so in the log). Production never skips checks.
3. **To production (about 5 minutes):** Actions > **promote** > target **production**. It moves `main` to the commit staging is on, creates the next release number (`v0.1.4` after `v0.1.3`), and starts the release check (the image must build). When that is green, on the server:
   ```
   sudo 9jaride-deploy deploy vX.Y.Z --dry-run
   sudo 9jaride-deploy deploy vX.Y.Z                    # add --with-migrations when the dry run says the release changes the database
   ```
   The run's summary page shows the exact commands with the right number.

## Rules that did not change
- Production is only changed by you, on the server. GitHub holds no key to it.
- Branches only move **forward**: if someone committed straight to `staging` or `main`, promote stops and says so instead of overwriting.
- A bad release is taken back with `sudo 9jaride-deploy rollback`.

## One exception: changes to `.github/workflows`
GitHub does not let a workflow push commits that change workflow files. A release that includes such a change goes the long way once: pull requests `develop` to `staging` to `main`, then tag. (The `branch-flow` check still allows this.) The first release after this change is such a case.

## What made it faster
- The three test jobs (`backend`, `backend-app-role`, `previous-release-compat`) run at the same time instead of one after another.
- `staging` and `main` are no longer tested again on push: GitHub keeps check results per commit, and they are the same commits.
- No pull request is needed to promote.
