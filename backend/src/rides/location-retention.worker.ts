import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { TrailBufferService } from './trail-buffer.service';
import { TrailStore } from './trail-store';

const LOCK_KEY = 727003;
/** How many days of GPS points are kept. Trips that were flagged, had an SOS or were kept by staff are copied to the archive first. */
export const DEFAULT_RETENTION_DAYS = 7;

export const retentionDays = (env: NodeJS.ProcessEnv = process.env) => {
  const n = Math.floor(Number(env.LOCATION_RETENTION_DAYS));
  return Number.isFinite(n) && n >= 1 ? n : DEFAULT_RETENTION_DAYS;
};

/** Once a day: archives the trails worth keeping, then deletes every GPS point older than the retention period. */
@Injectable()
export class LocationRetentionWorker {
  private readonly log = new Logger(LocationRetentionWorker.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Optional() private readonly trail?: TrailBufferService, @Optional() private readonly store?: TrailStore) {}

  @Cron('15 3 * * *', { timeZone: 'Africa/Lagos' })
  async scheduled(): Promise<void> { await this.run(); }

  /** Returns how many points were deleted, or null when another instance was already doing it. */
  async run(days = retentionDays()): Promise<number | null> {
    await this.trail?.flushAll();
    const c = await this.pool.connect();
    try {
      // one instance at a time, and never two overlapping runs
      if (!(await c.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY])).rows[0].ok) return null;
      try {
        const onServer = (await this.store?.retire(days)) ?? 0;
        const gone = onServer + ((await c.query('SELECT retire_location_points($1) AS n', [days])).rows[0].n as number);
        await c.query(`DELETE FROM rider_location_points WHERE received_at < now() - make_interval(days => $1::int)`, [days]);
        this.log.log(`location trails: ${gone} point(s) older than ${days} days deleted (flagged, SOS and kept trips archived first)`);
        return gone;
      } finally {
        await c.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
      }
    } catch (e) {
      this.log.error(`location retention failed: ${e}`);
      return null;
    } finally {
      c.release();
    }
  }
}
