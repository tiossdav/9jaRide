import { Global, Inject, Injectable, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { Pool, types } from 'pg';

// A calendar date (a licence expiry, a birthday, a chart day) is just a date. The default turns it into a moment at local midnight,
// which shows a day early on a server set to Nigerian time. Keep it as the text "YYYY-MM-DD".
types.setTypeParser(types.builtins.DATE, (v: string) => v);

export const PG_POOL = Symbol('PG_POOL');
export const REDIS = Symbol('REDIS');

/** Close connections on shutdown so a deploy drains cleanly (and tests can exit). */
@Injectable()
class InfraShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.pool.end(), this.redis.quit()]);
  }
}

// Postgres is the source of truth; Redis (Valkey) holds only live positions, locks and short-lived offers.
@Global()
@Module({
  providers: [
    InfraShutdown,
    {
      provide: PG_POOL,
      // Production runs on Neon and must use its DIRECT endpoint, not the pooled one: push notifications LISTEN for changes and payment reconciliation holds a
      // session lock, and both fail through a transaction-mode pooler (docs/NEON.md). Keep max small per instance: Neon limits the connections it allows.
      useFactory: () => {
        const num = (k: string, d: number) => Number(process.env[k]) || d;
        const pool = new Pool({
          connectionString: process.env.DATABASE_URL,
          max: num('PG_POOL_MAX', 20),
          // a network blip must fail fast, not hang a request for ever
          connectionTimeoutMillis: num('PG_CONNECT_TIMEOUT_MS', 5_000),
          idleTimeoutMillis: num('PG_IDLE_TIMEOUT_MS', 30_000),
          statement_timeout: num('PG_STATEMENT_TIMEOUT_MS', 30_000),
          keepAlive: true,
        });
        // an idle client that errors (database restart, dropped link) has no other listener and would crash the process
        pool.on('error', (e) => new Logger('PgPool').error(`idle database client error: ${e}`));
        return pool;
      },
    },
    {
      provide: REDIS,
      useFactory: () => new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379'),
    },
  ],
  exports: [PG_POOL, REDIS],
})
export class InfraModule {}
