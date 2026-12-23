import { BadRequestException, ForbiddenException, GoneException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { DRIVER_RECORDING_POLICY, RECORDING_POLICY_VERSION } from './recordings.policy';
import { EncryptedDbStorage, EncryptedFolderStorage, RecordingStorage, parseKey } from './recordings.storage';

export const MAX_SEGMENT_BYTES = 16 * 1024 * 1024;
/** A segment may not start before the driver confirmed arrival, allowing for the phone's clock being a little off the server's. */
const CLOCK_SKEW_MS = 2 * 60_000;

export interface RecordingRow {
  id: string; rideId: string; tripCode: string; segmentNo: number; startedAt: Date; endedAt: Date; durationS: number; sizeBytes: number;
  status: string; incidentRef: string | null; uploadedAt: Date; expiresAt: Date;
  driver: { id: string; name: string; phone: string }; rider: { id: string; name: string; phone: string };
}

/** The storage, built from the environment. Null (recording off) unless the key is valid. */
export function storageFromEnv(env: NodeJS.ProcessEnv = process.env, pool?: Pool): RecordingStorage | null {
  const key = parseKey(env.RECORDINGS_ENCRYPTION_KEY);
  if (!key) return null;
  // RECORDINGS_STORAGE=db keeps them in the database (a host whose files do not survive a restart); otherwise encrypted files in RECORDINGS_DIR
  if (env.RECORDINGS_STORAGE?.trim() === 'db' && pool) return new EncryptedDbStorage(pool, key);
  return new EncryptedFolderStorage(env.RECORDINGS_DIR?.trim() || './recordings', key);
}

@Injectable()
export class RecordingsService {
  private readonly log = new Logger(RecordingsService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject('RECORDING_STORAGE') private readonly storage: RecordingStorage | null) {}

  get enabled(): boolean { return this.storage !== null; }
  private retentionDays(): number { return Math.max(1, Math.floor(Number(process.env.RECORDINGS_RETENTION_DAYS ?? 30)) || 30); }

  // ---------------------------------------------------------------- the driver's agreement

  async policyFor(driverId: string) {
    const { rows } = await this.pool.query(`SELECT version FROM driver_recording_consents WHERE driver_id = $1`, [driverId]);
    return { enabled: this.enabled, version: RECORDING_POLICY_VERSION, text: DRIVER_RECORDING_POLICY, accepted: rows[0]?.version === RECORDING_POLICY_VERSION };
  }

  async accept(driverId: string, version: string) {
    if (version !== RECORDING_POLICY_VERSION) throw new BadRequestException('that is not the current notice, please read it again');
    await this.pool.query(
      `INSERT INTO driver_recording_consents (driver_id, version) VALUES ($1, $2)
       ON CONFLICT (driver_id) DO UPDATE SET version = EXCLUDED.version, accepted_at = now()`, [driverId, version]);
    return this.policyFor(driverId);
  }

  // ---------------------------------------------------------------- upload from the driver's phone

  /**
   * Keeps one piece of a trip's audio. All of these must hold, or nothing is stored: recording is on; the driver has agreed to the current
   * notice; the ride is theirs; and they have EXPLICITLY confirmed arrival (a row in the ride's status history, not a GPS guess), with
   * the piece not starting before that. Sending the same piece again returns the first copy and never replaces it.
   */
  async save(driverId: string, rideId: string, input: { segmentNo: number; startedAt: Date; endedAt: Date; bytes: Buffer | undefined }) {
    if (!this.storage) throw new ServiceUnavailableException('trip audio recording is not set up');
    const bytes = input.bytes;
    if (!bytes || bytes.length === 0) throw new BadRequestException('no audio was sent');
    if (bytes.length > MAX_SEGMENT_BYTES) throw new BadRequestException('that recording piece is too big');
    if (bytes.length < 12 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') throw new BadRequestException('that is not an audio recording');
    if (!Number.isInteger(input.segmentNo) || input.segmentNo < 0 || input.segmentNo > 500) throw new BadRequestException('bad piece number');
    if (!(input.endedAt >= input.startedAt)) throw new BadRequestException('the recording ends before it starts');

    const consent = await this.policyFor(driverId);
    if (!consent.accepted) throw new ForbiddenException({ message: 'agree to the trip audio notice first', code: 'recording_consent_required' });

    const ride = (await this.pool.query(
      `SELECT r.id, r.rider_id, r.updated_at,
              (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'DRIVER_ARRIVED' ORDER BY id LIMIT 1) AS arrived_at
         FROM rides r WHERE r.id = $1 AND r.driver_id = $2`, [rideId, driverId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    if (!ride.arrived_at) throw new ForbiddenException({ message: 'recording starts only after you confirm arrival', code: 'arrival_not_confirmed' });
    if (input.startedAt.getTime() < new Date(ride.arrived_at).getTime() - CLOCK_SKEW_MS) throw new ForbiddenException({ message: 'that recording began before arrival was confirmed', code: 'before_arrival' });
    if (Date.now() - new Date(ride.updated_at).getTime() > 12 * 3600_000) throw new ForbiddenException('this trip ended too long ago to accept more audio');

    const existing = (await this.pool.query(`SELECT id FROM trip_recordings WHERE ride_id = $1 AND segment_no = $2`, [rideId, input.segmentNo])).rows[0];
    if (existing) return { id: existing.id as string, duplicate: true };

    const d = new Date();
    const storageKey = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${rideId}/${input.segmentNo}-${randomBytes(8).toString('hex')}.enc`;
    await this.storage.put(storageKey, bytes);
    try {
      const durationS = Math.max(0, Math.round((input.endedAt.getTime() - input.startedAt.getTime()) / 1000));
      const sha = createHash('sha256').update(bytes).digest('hex');
      const { rows } = await this.pool.query(
        `INSERT INTO trip_recordings (ride_id, driver_id, rider_id, segment_no, started_at, ended_at, duration_s, size_bytes, sha256, storage_key, consent_version, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + make_interval(days => $12))
         ON CONFLICT (ride_id, segment_no) DO NOTHING RETURNING id`,
        [rideId, driverId, ride.rider_id, input.segmentNo, input.startedAt, input.endedAt, durationS, bytes.length, sha, storageKey, RECORDING_POLICY_VERSION, this.retentionDays()],
      );
      if (!rows[0]) { await this.storage.destroy(storageKey); const again = (await this.pool.query(`SELECT id FROM trip_recordings WHERE ride_id = $1 AND segment_no = $2`, [rideId, input.segmentNo])).rows[0]; return { id: again.id as string, duplicate: true }; }
      return { id: rows[0].id as string, duplicate: false };
    } catch (e) {
      await this.storage.destroy(storageKey).catch(() => undefined); // never leave audio behind that the database does not know about
      throw e;
    }
  }

  // ---------------------------------------------------------------- staff

  /**
   * The recordings, newest first. With `grouped` the page counts trips, not pieces: `total` is the number of trips and every piece of each trip on the page is
   * included, in order, so a trip with eight pieces is never cut in two by the page edge.
   */
  async list(q: { search?: string; page?: number; pageSize?: number; grouped?: boolean }): Promise<{ total: number; items: RecordingRow[] }> {
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
    const offset = (Math.max(1, q.page ?? 1) - 1) * pageSize;
    const search = q.search?.trim() ? `%${q.search.trim().replace(/[%_\\]/g, '\\$&')}%` : null;
    const where = `($1::text IS NULL OR r.short_code ILIKE $1 OR r.id::text ILIKE $1 OR d.full_name ILIKE $1 OR d.phone ILIKE $1 OR u.full_name ILIKE $1 OR u.phone ILIKE $1 OR d.id::text ILIKE $1 OR u.id::text ILIKE $1 OR t.incident_ref ILIKE $1)`;
    const from = `FROM trip_recordings t JOIN rides r ON r.id = t.ride_id JOIN users d ON d.id = t.driver_id JOIN users u ON u.id = t.rider_id`;
    const columns = `t.id, t.ride_id, r.short_code, t.segment_no, t.started_at, t.ended_at, t.duration_s, t.size_bytes, t.status, t.incident_ref, t.uploaded_at, t.expires_at,
              d.id AS d_id, d.full_name AS d_name, d.phone AS d_phone, u.id AS u_id, u.full_name AS u_name, u.phone AS u_phone`;
    let total: number;
    let rows: any[];
    if (q.grouped) {
      total = (await this.pool.query(`SELECT count(DISTINCT t.ride_id)::int AS n ${from} WHERE ${where}`, [search])).rows[0].n as number;
      const trips = (await this.pool.query(
        `SELECT t.ride_id FROM trip_recordings t JOIN rides r ON r.id = t.ride_id JOIN users d ON d.id = t.driver_id JOIN users u ON u.id = t.rider_id
          WHERE ${where} GROUP BY t.ride_id ORDER BY min(t.started_at) DESC, t.ride_id LIMIT $2 OFFSET $3`, [search, pageSize, offset])).rows.map((r) => r.ride_id as string);
      rows = trips.length === 0 ? [] : (await this.pool.query(
        `SELECT ${columns} ${from} WHERE t.ride_id = ANY($1::uuid[]) ORDER BY array_position($1::uuid[], t.ride_id), t.segment_no`, [trips])).rows;
    } else {
      total = (await this.pool.query(`SELECT count(*)::int AS n ${from} WHERE ${where}`, [search])).rows[0].n as number;
      rows = (await this.pool.query(`SELECT ${columns} ${from} WHERE ${where} ORDER BY t.started_at DESC, t.segment_no LIMIT $2 OFFSET $3`, [search, pageSize, offset])).rows;
    }
    return {
      total,
      items: rows.map((r) => ({
        id: r.id, rideId: r.ride_id, tripCode: r.short_code, segmentNo: r.segment_no, startedAt: r.started_at, endedAt: r.ended_at, durationS: r.duration_s,
        sizeBytes: Number(r.size_bytes), status: r.status, incidentRef: r.incident_ref, uploadedAt: r.uploaded_at, expiresAt: r.expires_at,
        driver: { id: r.d_id, name: r.d_name, phone: r.d_phone }, rider: { id: r.u_id, name: r.u_name, phone: r.u_phone },
      })),
    };
  }

  /** The decrypted audio for staff. 404 when there is no such recording, 410 when it has been deleted. */
  async open(id: string): Promise<{ bytes: Buffer; tripCode: string; segmentNo: number }> {
    if (!this.storage) throw new ServiceUnavailableException('trip audio recording is not set up');
    const row = (await this.pool.query(`SELECT t.storage_key, t.status, t.segment_no, r.short_code FROM trip_recordings t JOIN rides r ON r.id = t.ride_id WHERE t.id = $1`, [id])).rows[0];
    if (!row) throw new NotFoundException('recording not found');
    if (row.status !== 'AVAILABLE') throw new GoneException('this recording has been deleted');
    try {
      return { bytes: await this.storage.get(row.storage_key), tripCode: row.short_code, segmentNo: row.segment_no };
    } catch (e) {
      this.log.error(`recording ${id} could not be opened: ${e}`);
      throw new ServiceUnavailableException('this recording could not be opened');
    }
  }

  /** Ties a recording to a reported incident (or clears it with an empty reference). While tied, it is not deleted by the retention rule. */
  async linkIncident(id: string, reference: string | null): Promise<void> {
    const { rowCount } = await this.pool.query(`UPDATE trip_recordings SET incident_ref = $2 WHERE id = $1 AND status = 'AVAILABLE'`, [id, reference?.trim() || null]);
    if (!rowCount) throw new NotFoundException('recording not found');
  }

  /** Every look at a recording is written to the staff audit log, which cannot be edited or deleted. */
  async audit(staffId: string, action: 'play' | 'download', recordingId: string, ip: string | null): Promise<void> {
    await this.pool.query(
      `INSERT INTO staff_audit_log (staff_id, method, path, params, status_code, ip) VALUES ($1, 'GET', $2, $3, 200, $4)`,
      [staffId, `/admin/recordings/:id/audio (${action})`, JSON.stringify({ recordingId, action }), ip],
    );
  }

  // ---------------------------------------------------------------- retention

  /** Deletes recordings past their retention date that are not tied to an incident: the file is overwritten and removed, the record is kept as DELETED. */
  async purgeExpired(limit = 200): Promise<number> {
    if (!this.storage) return 0;
    const { rows } = await this.pool.query(
      `SELECT id, storage_key FROM trip_recordings WHERE status = 'AVAILABLE' AND incident_ref IS NULL AND expires_at < now() ORDER BY expires_at LIMIT $1`, [limit]);
    let done = 0;
    for (const r of rows) {
      try {
        await this.storage.destroy(r.storage_key);
        await this.pool.query(`UPDATE trip_recordings SET status = 'DELETED', deleted_at = now() WHERE id = $1`, [r.id]);
        done++;
      } catch (e) {
        this.log.error(`could not delete recording ${r.id}: ${e}`); // left in place and tried again at the next run
      }
    }
    return done;
  }
}
