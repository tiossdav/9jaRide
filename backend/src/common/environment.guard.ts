/** Exact host, "*.suffix" (a real sub-domain), or "prefix*". */
function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith('*.')) return host.endsWith(pattern.slice(1));
  if (pattern.endsWith('*')) return host.startsWith(pattern.slice(0, -1));
  return host === pattern;
}

/**
 * A staging copy must never be able to touch production data or take real money. This is checked before anything else starts (the server and the
 * migration step both call it), so a mistaken setting stops the process instead of writing to the wrong place.
 *
 * Only a service that says APP_ENV=staging is checked; production and a developer's own machine (APP_ENV unset) behave exactly as before.
 *
 * A staging service must state which database hosts it may use (STAGING_DB_HOSTS, comma-separated; "*.suffix" matches a sub-domain, "prefix*" a prefix
 * such as "dpg-*"). With no list it refuses to start: a missing rule is treated as "not safe", never as "anything goes".
 */
export function environmentProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  if ((env.APP_ENV ?? '').trim().toLowerCase() !== 'staging') return [];
  const problems: string[] = [];

  const allowed = (env.STAGING_DB_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (allowed.length === 0) problems.push('STAGING_DB_HOSTS is not set: a staging service must list the database hosts it may use.');

  let host = '';
  try { host = new URL(env.DATABASE_URL ?? '').hostname.toLowerCase(); } catch { /* reported below */ }
  if (!host) problems.push('DATABASE_URL is missing or not a valid address.');
  else if (allowed.length && !allowed.some((a) => hostMatches(host, a))) {
    problems.push(`The database host "${host}" is not one of the staging databases (STAGING_DB_HOSTS).`);
  }

  // production database settings must not even be present on a staging service
  for (const key of ['NEON_APP_URL', 'NEON_MIGRATOR_URL']) {
    if ((env[key] ?? '').trim()) problems.push(`${key} is set: that is a production database setting and does not belong on staging.`);
  }
  if ((env.PAYSTACK_SECRET_KEY ?? '').trim().startsWith('sk_live_')) problems.push('PAYSTACK_SECRET_KEY is a LIVE key: staging may only use a test key.');
  return problems;
}

/** Stops the process with a plain explanation when staging is set up unsafely. */
export function assertEnvironmentSafe(env: NodeJS.ProcessEnv = process.env): void {
  const problems = environmentProblems(env);
  if (problems.length === 0) return;
  throw new Error(`Refusing to start (APP_ENV=staging is not safe):\n - ${problems.join('\n - ')}`);
}
