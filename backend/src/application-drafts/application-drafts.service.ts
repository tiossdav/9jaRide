import { ConflictException, HttpException, HttpStatus, Inject, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';

export const FORM_KEY = 'driver_application';
export const DRAFT_DAYS = 60;
const MAX_STEP = 9;
const MAX_UPLOADS = 12;

/** The only fields a draft may hold, and the longest each may be. Anything else is dropped, so a draft can never carry a field the form does not have. */
const TEXT_FIELDS: Record<string, number> = {
  arrangement: 40, dob: 10, address: 300, nin: 20, lassdri: 40, email: 254,
  kinName: 120, kinPhone: 20, kinRelationship: 60, kinAddress: 300,
  category: 20, plate: 20, make: 60, colour: 40, ownerName: 120, ownerPhone: 20, share: 6, owed: 14,
  licenceNumber: 40, licenceExpiry: 10, insuranceNumber: 40, insuranceExpiry: 10,
  emailVerified: 254, agreedSig: 200,
};
const UPLOAD_KINDS = ['drivers_licence', 'nin', 'lassdri', 'vehicle_papers', 'insurance', 'vehicle_photo', 'road_worthiness', 'selfie'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DraftView { data: Record<string, unknown>; step: number; version: number; updatedAt: string }
export interface DraftInput { data: unknown; step: unknown; baseVersion: unknown; saveId: unknown }

/** Thrown when another tab or device saved a newer version. Carries that version so the form can offer it. */
export class DraftConflict extends ConflictException {
  constructor(readonly current: DraftView) { super({ code: 'draft_conflict', message: 'A newer saved copy exists.', current }); }
}

@Injectable()
export class ApplicationDraftsService {
  private readonly log = new Logger(ApplicationDraftsService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The saved copy, with any picture the server no longer has left off the list, so the form never shows a document as added that is not there. */
  async get(userId: string): Promise<DraftView | null> {
    const { rows } = await this.pool.query(
      `SELECT data, step, version, updated_at FROM application_drafts WHERE user_id = $1 AND form_key = $2 AND expires_at > now()`, [userId, FORM_KEY]);
    if (!rows[0]) return null;
    const draft = view(rows[0]);
    const uploads = draft.data.uploads as Record<string, { id: string }> | undefined;
    if (uploads && Object.keys(uploads).length) {
      const known = await this.pool.query(`SELECT id FROM uploaded_files WHERE owner_id = $1 AND id = ANY($2::uuid[])`, [userId, [...new Set(Object.values(uploads).map((u) => u.id))]]);
      const have = new Set(known.rows.map((r) => r.id as string));
      draft.data = { ...draft.data, uploads: Object.fromEntries(Object.entries(uploads).filter(([, u]) => have.has(u.id))) };
    }
    return draft;
  }

  /** Copies nobody has touched for their whole life are removed (they hold identity numbers, so they are not kept for ever). A day of grace after expiry. */
  @Cron('20 3 * * *')
  async purgeExpired(): Promise<number> {
    const res = await this.pool.query(`DELETE FROM application_drafts WHERE expires_at < now() - interval '1 day'`);
    if (res.rowCount) this.log.log(`removed ${res.rowCount} expired application draft(s)`);
    return res.rowCount ?? 0;
  }

  /**
   * Saves a new version. `baseVersion` is the version the caller last saw (0 for the first save): if the stored version has moved on, nothing is
   * written and the stored copy comes back as a conflict. `saveId` makes a retry safe: repeating a save that already landed answers with that save.
   */
  async put(userId: string, input: DraftInput): Promise<DraftView> {
    const data = await this.clean(userId, input.data);
    const { step, baseVersion: base, saveId } = input;
    if (!Number.isInteger(step) || (step as number) < 0 || (step as number) > MAX_STEP) throw new UnprocessableEntityException('step is not valid');
    if (!Number.isInteger(base) || (base as number) < 0) throw new UnprocessableEntityException('baseVersion is not valid');
    if (typeof saveId !== 'string' || !UUID.test(saveId)) throw new UnprocessableEntityException('saveId is not valid');
    const expires = `now() + interval '${DRAFT_DAYS} days'`;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // the row lock orders concurrent saves for one driver; the first save races on the primary key instead
      const found = (await client.query(
        `SELECT data, step, version, updated_at, last_save_id, expires_at <= now() AS expired FROM application_drafts WHERE user_id = $1 AND form_key = $2 FOR UPDATE`, [userId, FORM_KEY])).rows[0];
      // A copy that has expired counts as gone (reading it says so too): this save starts a new one, instead of meeting a ghost and reporting a conflict with it.
      if (found?.expired) await client.query(`DELETE FROM application_drafts WHERE user_id = $1 AND form_key = $2`, [userId, FORM_KEY]);
      const cur = found && !found.expired ? found : undefined;
      let out: DraftView;
      if (!cur) {
        if (base !== 0) throw new DraftConflict(emptyView()); // the draft this save was based on is gone (deleted or expired)
        const r = await client.query(
          `INSERT INTO application_drafts (user_id, form_key, data, step, version, last_save_id, expires_at) VALUES ($1, $2, $3, $4, 1, $5, ${expires})
           ON CONFLICT (user_id, form_key) DO NOTHING RETURNING data, step, version, updated_at`, [userId, FORM_KEY, data, step, saveId]);
        if (!r.rows[0]) throw new DraftConflict(emptyView()); // another request created it a moment ago: the caller reloads and merges
        out = view(r.rows[0]);
      } else if (cur.last_save_id === saveId) {
        out = view(cur); // this very save already landed (the answer was lost on the way back)
      } else if (cur.version !== base) {
        throw new DraftConflict(view(cur));
      } else {
        const r = await client.query(
          `UPDATE application_drafts SET data = $3, step = $4, version = version + 1, last_save_id = $5, updated_at = now(), expires_at = ${expires}
           WHERE user_id = $1 AND form_key = $2 RETURNING data, step, version, updated_at`, [userId, FORM_KEY, data, step, saveId]);
        out = view(r.rows[0]);
      }
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async remove(userId: string): Promise<void> {
    await this.pool.query(`DELETE FROM application_drafts WHERE user_id = $1 AND form_key = $2`, [userId, FORM_KEY]);
  }

  /** Keeps only known fields with the right type and length; every uploaded file must be one this person uploaded. */
  private async clean(userId: string, raw: unknown): Promise<Record<string, unknown>> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UnprocessableEntityException('data must be an object');
    if (JSON.stringify(raw).length > 20_000) throw new HttpException('the draft is too large', HttpStatus.PAYLOAD_TOO_LARGE);
    const src = raw as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, max] of Object.entries(TEXT_FIELDS)) {
      const v = src[k];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.length > max) throw new UnprocessableEntityException(`${k} is not valid`);
      out[k] = v;
    }
    const uploads = src.uploads;
    if (uploads !== undefined) {
      if (!uploads || typeof uploads !== 'object' || Array.isArray(uploads) || Object.keys(uploads).length > MAX_UPLOADS) throw new UnprocessableEntityException('uploads is not valid');
      const kept: Record<string, { id: string; name: string }> = {};
      for (const [kind, u] of Object.entries(uploads as Record<string, unknown>)) {
        const f = u as { id?: unknown; name?: unknown };
        if (!UPLOAD_KINDS.includes(kind) || typeof f?.id !== 'string' || !UUID.test(f.id) || typeof f.name !== 'string' || f.name.length > 200) throw new UnprocessableEntityException('uploads is not valid');
        kept[kind] = { id: f.id, name: f.name };
      }
      const ids = [...new Set(Object.values(kept).map((f) => f.id))];
      if (ids.length) {
        const own = await this.pool.query(`SELECT id FROM uploaded_files WHERE owner_id = $1 AND id = ANY($2::uuid[])`, [userId, ids]);
        if (own.rowCount !== ids.length) {
          // Say which pictures: the form takes exactly those off its list, and the next save goes through. A bare refusal would repeat for ever.
          const have = new Set(own.rows.map((r) => r.id as string));
          const kinds = Object.entries(kept).filter(([, f]) => !have.has(f.id)).map(([kind]) => kind);
          throw new UnprocessableEntityException({ code: 'draft_files_missing', message: 'a picture in the saved form is not yours or no longer exists', kinds });
        }
      }
      out.uploads = kept;
    }
    return out;
  }
}

const emptyView = (): DraftView => ({ data: {}, step: 0, version: 0, updatedAt: new Date(0).toISOString() });
const view = (r: { data: Record<string, unknown>; step: number; version: number; updated_at: Date }): DraftView =>
  ({ data: r.data, step: r.step, version: r.version, updatedAt: new Date(r.updated_at).toISOString() });
