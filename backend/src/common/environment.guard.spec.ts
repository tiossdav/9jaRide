import { assertEnvironmentSafe, environmentProblems } from './environment.guard';

const staging = { APP_ENV: 'staging', STAGING_DB_HOSTS: '*.render.com,localhost', DATABASE_URL: 'postgres://u:p@dpg-abc.oregon-postgres.render.com/db' };

describe('environment guard', () => {
  it('does nothing for production, a developer machine, or any service that does not say it is staging', () => {
    expect(environmentProblems({})).toEqual([]);
    expect(environmentProblems({ APP_ENV: 'production', DATABASE_URL: 'postgres://u:p@ep-x.neon.tech/jaride', PAYSTACK_SECRET_KEY: 'sk_live_x' })).toEqual([]);
    expect(environmentProblems({ APP_ENV: 'development' })).toEqual([]);
  });

  it('accepts a staging service that uses a listed database host and a test key', () => {
    expect(environmentProblems({ ...staging, PAYSTACK_SECRET_KEY: 'sk_test_abc' })).toEqual([]);
    expect(environmentProblems({ ...staging, DATABASE_URL: 'postgres://u:p@localhost:5432/jaride' })).toEqual([]);
    expect(() => assertEnvironmentSafe(staging)).not.toThrow();
  });

  it('refuses a staging service pointed at a database that is not listed (the production one)', () => {
    const p = environmentProblems({ ...staging, DATABASE_URL: 'postgresql://u:p@ep-nameless-sea-x.c-8.eu-central-1.aws.neon.tech/jaride' });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/not one of the staging databases/);
    expect(() => assertEnvironmentSafe({ ...staging, DATABASE_URL: 'postgresql://u:p@x.neon.tech/jaride' })).toThrow(/Refusing to start/);
  });

  it('matches a wildcard only on a real sub-domain, not on a look-alike host', () => {
    expect(environmentProblems({ ...staging, DATABASE_URL: 'postgres://u:p@evilrender.com/db' })).toHaveLength(1);
    expect(environmentProblems({ ...staging, DATABASE_URL: 'postgres://u:p@render.com.attacker.io/db' })).toHaveLength(1);
  });

  it('accepts the Render internal database address through a prefix pattern, and nothing else that merely contains it', () => {
    const env = { ...staging, STAGING_DB_HOSTS: 'dpg-*' };
    expect(environmentProblems({ ...env, DATABASE_URL: 'postgres://u:p@dpg-d1x2y3-a/db' })).toEqual([]);
    expect(environmentProblems({ ...env, DATABASE_URL: 'postgres://u:p@my-dpg-d1x-a.neon.tech/db' })).toHaveLength(1);
  });

  it('fails closed: no list of allowed hosts, or no database address, is not safe', () => {
    expect(environmentProblems({ APP_ENV: 'staging', DATABASE_URL: staging.DATABASE_URL }).join(' ')).toMatch(/STAGING_DB_HOSTS is not set/);
    expect(environmentProblems({ APP_ENV: 'staging', STAGING_DB_HOSTS: 'localhost' }).join(' ')).toMatch(/DATABASE_URL is missing/);
    expect(environmentProblems({ ...staging, DATABASE_URL: 'not a url' }).join(' ')).toMatch(/DATABASE_URL is missing/);
  });

  it('refuses production database settings and a live payment key on staging', () => {
    const p = environmentProblems({ ...staging, NEON_APP_URL: 'postgres://x', NEON_MIGRATOR_URL: 'postgres://y', PAYSTACK_SECRET_KEY: 'sk_live_abc' });
    expect(p).toHaveLength(3);
    expect(p.join(' ')).toMatch(/NEON_APP_URL/);
    expect(p.join(' ')).toMatch(/LIVE key/);
  });

  it('never prints a secret in its messages', () => {
    const text = environmentProblems({ ...staging, DATABASE_URL: 'postgresql://user:SECRETPASS@x.neon.tech/jaride', PAYSTACK_SECRET_KEY: 'sk_live_SECRETKEY' }).join(' ');
    expect(text).not.toMatch(/SECRETPASS|SECRETKEY/);
  });
});
