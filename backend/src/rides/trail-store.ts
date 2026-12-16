import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, QueryResult, QueryResultRow } from 'pg';
import { PG_POOL } from '../common/infra.module';

const SCHEMA = [
  `CREATE EXTENSION IF NOT EXISTS postgis`,
  `CREATE TABLE IF NOT EXISTS driver_location_points (
     driver_id uuid NOT NULL, recorded_at timestamptz NOT NULL, location geography(Point, 4326) NOT NULL, accuracy_m real, speed_kmh real,
     received_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (driver_id, recorded_at))`,
  `CREATE INDEX IF NOT EXISTS driver_location_points_time ON driver_location_points (recorded_at)`,
];

/**
 * Where the drivers' GPS trail lives. With TRAIL_DATABASE_URL set it is a database of its own on the application server; without it, the main database, as
 * before. Only the trail itself moves: trips, fares and the archive of trails worth keeping (flagged, SOS, held) stay in the main database.
 */
@Injectable()
export class TrailStore implements OnModuleDestroy {
  private readonly log = new Logger(TrailStore.name);
  readonly separate: boolean;
  private readonly db: Pool;
  private ready: Promise<void> | null = null;

  constructor(@Inject(PG_POOL) private readonly main: Pool) {
    const url = process.env.TRAIL_DATABASE_URL?.trim();
    this.separate = !!url;
    this.db = url ? new Pool({ connectionString: url, max: Number(process.env.TRAIL_POOL_MAX) || 10, connectionTimeoutMillis: 5_000 }) : main;
    if (url) this.db.on('error', (e) => this.log.error(`the trail database connection failed: ${e.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.separate) await this.db.end();
  }

  /** Makes the table on first use, not at start-up: the API still starts, and takes bookings, while the trail database is down. */
  private ensure(): Promise<void> {
    if (!this.separate) return Promise.resolve();
    this.ready ??= (async () => {
      const c = await this.db.connect();
      try {
        await c.query('SELECT pg_advisory_lock(727004)');
        try {
          for (const sql of SCHEMA) await c.query(sql);
        } finally {
          await c.query('SELECT pg_advisory_unlock(727004)');
        }
      } finally {
        c.release();
      }
    })().catch((e) => {
      this.ready = null; // try again next time
      throw e;
    });
    return this.ready;
  }

  async query<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    await this.ensure();
    return this.db.query<T>(sql, params);
  }

  /** Copies one trip's trail (30 s before the driver took it to 60 s after its last change) into the archive in the main database. Returns how many points were new. */
  async archive(rideId: string, reason: 'sos' | 'held' | 'flagged'): Promise<number> {
    const w = (await this.main.query(
      `SELECT r.driver_id, COALESCE(min(h.created_at) FILTER (WHERE h.to_status = 'DRIVER_ASSIGNED'), min(h.created_at)) AS t0, max(h.created_at) AS t1
         FROM rides r JOIN ride_status_history h ON h.ride_id = r.id WHERE r.id = $1 AND r.driver_id IS NOT NULL GROUP BY r.driver_id`, [rideId])).rows[0];
    if (!w) return 0;
    const { rows } = await this.query(
      `SELECT recorded_at AS t, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, accuracy_m AS a, speed_kmh AS s FROM driver_location_points
        WHERE driver_id = $1 AND recorded_at >= $2::timestamptz - interval '30 seconds' AND recorded_at <= $3::timestamptz + interval '60 seconds'`, [w.driver_id, w.t0, w.t1]);
    if (!rows.length) return 0;
    return Number((await this.main.query(`SELECT archive_trail_points($1, $2, $3::jsonb) AS n`, [rideId, reason, JSON.stringify(rows)])).rows[0].n);
  }

  /**
   * The daily clean-up of the server's own trail database: every flagged, SOS or held trip with points about to go is archived first, and nothing is deleted
   * unless all of those copies succeeded. Returns how many points were deleted.
   */
  async retire(days: number): Promise<number> {
    if (!this.separate) return 0;
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const old = (await this.query(`SELECT driver_id, max(recorded_at) AS newest FROM driver_location_points WHERE recorded_at < $1 GROUP BY driver_id`, [cutoff])).rows;
    if (!old.length) return 0;
    const keep = (await this.main.query(
      `SELECT ri.id, CASE WHEN EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = ri.id) THEN 'sos'
                          WHEN EXISTS (SELECT 1 FROM trip_trail_holds h WHERE h.ride_id = ri.id) THEN 'held' ELSE 'flagged' END AS why
         FROM rides ri JOIN unnest($1::uuid[], $2::timestamptz[]) AS o(driver_id, newest) ON o.driver_id = ri.driver_id AND ri.created_at - interval '1 hour' <= o.newest
        WHERE EXISTS (SELECT 1 FROM trip_distance_checks d WHERE d.ride_id = ri.id AND d.flagged)
           OR EXISTS (SELECT 1 FROM sos_events s WHERE s.ride_id = ri.id)
           OR EXISTS (SELECT 1 FROM trip_trail_holds h WHERE h.ride_id = ri.id)`,
      [old.map((r) => r.driver_id), old.map((r) => r.newest)])).rows;
    for (const r of keep) await this.archive(r.id, r.why);
    let gone = 0;
    for (;;) {
      const n = (await this.query(`DELETE FROM driver_location_points WHERE ctid IN (SELECT ctid FROM driver_location_points WHERE recorded_at < $1 LIMIT 20000)`, [cutoff])).rowCount ?? 0;
      gone += n;
      if (!n) return gone;
    }
  }
}
