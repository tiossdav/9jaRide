# 9jaRide website

The public site (9jaridepro.com) and the driver sign-up form (`/drive/apply/`). Next.js 16 as a **static export** (a folder of files, no server), Tailwind v4.

**It lives in this repository on purpose and is never excluded from git.** A change that has a web side and an app or API side (a new field in the driver application, for
example) is one branch and one pull request, so the checks see all of it together and nothing is left behind on one side. The `website` job in
`.github/workflows/ci.yml` lints, type-checks, tests and builds it on every pull request, beside the API, admin portal and app checks.

## Run it

```bash
npm ci
npm run dev        # http://localhost:3000
```

The sign-up form talks to the API at `NEXT_PUBLIC_API_BASE` (default `https://api.9jaridepro.com`). To try it against an API on your own machine:

```bash
NEXT_PUBLIC_API_BASE=http://127.0.0.1:3010 npm run dev -- -p 3001     # and start the API with WEBSITE_ORIGIN=http://localhost:3001
```

The development server runs every effect twice on purpose, so the network tab shows doubled requests that do not exist in the built site.

## Check it

```bash
npm run lint
npm run typecheck
npm test           # the form's rules and plumbing, no server needed (src/**/*.test.ts)
npm run build      # makes the "out" folder: what goes on the server
```

## Put it on the live server

Run `/opt/9jaride/update.sh` on the server. It pulls `main`, builds the admin portal **and this site** there (in a Docker container, with `NEXT_PUBLIC_API_BASE=https://api.9jaridepro.com`),
and swaps each finished build in with two renames, so a visitor never meets a half-copied site. Do it right after the API release (`sudo 9jaride-deploy deploy vX.Y.Z`) so the site
and the API change together. The previous copy stays in `/var/www/9jaride-site.old` until the next update; to put it back:

```bash
mv /var/www/9jaride-site /var/www/9jaride-site.bad && mv /var/www/9jaride-site.old /var/www/9jaride-site
```

Nothing is built or copied from a laptop any more.

The nginx file for the site is `deploy/hostinger/nginx-website.conf`. The security headers it includes are in `deploy/hostinger/nginx-security-headers.conf`
(see `docs/WEB_SECURITY.md`).

## If the build fails on Windows

* "swc binary is not a valid Win32 application": the download was cut short. Delete `node_modules/@next/swc-win32-x64-msvc`, then
  `npm install @next/swc-win32-x64-msvc@16.4.0 --no-save`.
* `EBUSY` while rebuilding: stop whatever is serving the `out` folder (for example `python -m http.server`) and build again.

## Where things are

* `src/app/drive/apply/` and `src/components/apply/`: the sign-up form and its steps. Rules the form and the server both apply: `src/lib/applyRules.ts`, `src/lib/uploadRules.ts`.
* `src/lib/availability.ts`: the shared "is this number taken?" answer (one request per number, out-of-date replies ignored).
* `src/lib/draftSync.ts`: saved progress (on the device and on the server). See `docs/FORM_AUTOSAVE.md`.
* `src/lib/site.ts`: store links and contact details. The privacy and terms pages still carry highlighted TODO fields that need the company's legal text.
