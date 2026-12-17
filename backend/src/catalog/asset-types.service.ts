import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { forgetTypes, resolveCategory } from './passenger-types';

export interface AssetType { code: string; label: string; active: boolean; sortOrder: number }

/** The ride categories ("asset types"). Admins add, rename and switch them on or off; codes never change once made. */
@Injectable()
export class AssetTypesService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  /** What a rider may book now: switched on, and with approved fees already in force. */
  async offered(): Promise<{ code: string; label: string }[]> {
    const { rows } = await this.pool.query(
      `SELECT a.code, a.label FROM asset_types a
        WHERE a.active AND EXISTS (SELECT 1 FROM pricing_versions p WHERE p.category = a.code AND p.approved_at IS NOT NULL AND p.effective_from <= now())
        ORDER BY a.sort_order, a.code`,
    );
    return rows;
  }

  /** Just the names and switches, for the category pickers in the panel. The built-in general ride is marked `system`. */
  async names(): Promise<{ code: string; label: string; active: boolean; system: boolean }[]> {
    return (await this.pool.query(`SELECT code, label, active, system FROM asset_types ORDER BY sort_order, code`)).rows;
  }

  /** The category for a booking: what was asked for (an older type counts as the one now on), or the only one on. */
  resolve(code?: string | null): Promise<string> {
    return resolveCategory(this.pool, this.redis, code);
  }

  /** Are categories paused? While they are, the one built-in ride is what everybody books and drives. */
  async pauseState(): Promise<{ paused: boolean; changedAt: Date | null; rideFeesReady: boolean }> {
    const { rows } = await this.pool.query(
      `SELECT p.paused, p.changed_at,
              EXISTS (SELECT 1 FROM pricing_versions v JOIN asset_types a ON a.code = v.category AND a.system
                       WHERE v.approved_at IS NOT NULL AND v.effective_from <= now()) AS fees
         FROM category_pause p`,
    );
    return { paused: rows[0].paused, changedAt: rows[0].changed_at, rideFeesReady: rows[0].fees };
  }

  /**
   * Pause categories: every category must already be switched off (nothing is saved or restored), and the general ride must have approved fees, or
   * nobody could book. Resume: the general ride goes off and the categories named in `switchOn` come on, so there is always something to book.
   */
  async setPaused(paused: boolean, staffId: string, switchOn: string[] = []): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const cur = (await client.query(`SELECT paused FROM category_pause FOR UPDATE`)).rows[0];
      if (cur.paused === paused) { await client.query('ROLLBACK'); return; }
      if (paused) {
        const on = (await client.query(`SELECT label FROM asset_types WHERE active AND NOT system ORDER BY sort_order`)).rows.map((r) => r.label);
        if (on.length) throw new ConflictException({ code: 'categories_still_on', message: `switch off every category first (${on.join(', ')} still on)` });
        const fees = await client.query(
          `SELECT 1 FROM pricing_versions v JOIN asset_types a ON a.code = v.category AND a.system WHERE v.approved_at IS NOT NULL AND v.effective_from <= now() LIMIT 1`,
        );
        if (!fees.rowCount) throw new ConflictException({ code: 'ride_fees_missing', message: 'set the fees for Ride in Trip Fees, and have a second admin approve them, before pausing categories' });
        await client.query(`UPDATE asset_types SET active = true WHERE system`);
      } else {
        const wanted = [...new Set(switchOn)];
        if (!wanted.length) throw new BadRequestException({ code: 'choose_categories', message: 'choose the categories to switch back on' });
        const ok = await client.query(
          `SELECT code FROM asset_types a WHERE NOT a.system AND a.code = ANY($1)
              AND EXISTS (SELECT 1 FROM pricing_versions p WHERE p.category = a.code AND p.approved_at IS NOT NULL AND p.effective_from <= now())`,
          [wanted],
        );
        if (ok.rowCount !== wanted.length) throw new ConflictException({ code: 'category_not_ready', message: 'every category you switch on needs fees in force' });
        await client.query(`UPDATE asset_types SET active = (code = ANY($1)) WHERE NOT system`, [wanted]);
        await client.query(`UPDATE asset_types SET active = false WHERE system`);
      }
      await client.query(`UPDATE category_pause SET paused = $1, changed_by = $2, changed_at = now()`, [paused, staffId]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    await forgetTypes(this.redis);
  }

  /** Each type with how many vehicles use it and whether it can be booked yet. */
  async list() {
    const { rows } = await this.pool.query(
      `SELECT a.code, a.label, a.active, a.sort_order, a.created_at,
              (SELECT count(*)::int FROM vehicles v WHERE v.category = a.code) AS vehicles,
              (SELECT count(*)::int FROM vehicles v WHERE v.category = a.code AND v.active AND v.suspended_at IS NULL) AS vehicles_active,
              EXISTS (SELECT 1 FROM pricing_versions p WHERE p.category = a.code AND p.approved_at IS NOT NULL AND p.effective_from <= now()) AS has_fees
         FROM asset_types a WHERE NOT a.system ORDER BY a.sort_order, a.code`,
    );
    return rows.map((r) => ({
      code: r.code, label: r.label, active: r.active, sortOrder: r.sort_order, createdAt: r.created_at,
      vehicles: r.vehicles, vehiclesInUse: r.vehicles_active, hasFees: r.has_fees, bookable: r.active && r.has_fees,
    }));
  }

  async create(input: { code: string; label: string }): Promise<void> {
    const code = input.code.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(code)) throw new BadRequestException('the code must be 2 to 30 lowercase letters, numbers or underscores, starting with a letter');
    const label = input.label.trim();
    if (label.length < 2 || label.length > 40) throw new BadRequestException('the name must be 2 to 40 characters');
    try {
      await this.pool.query(`INSERT INTO asset_types (code, label, sort_order) VALUES ($1, $2, COALESCE((SELECT max(sort_order) + 10 FROM asset_types), 10))`, [code, label]);
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('a category with that code already exists');
      throw e;
    }
    await forgetTypes(this.redis);
  }

  async update(code: string, patch: { label?: string; active?: boolean }): Promise<void> {
    if (patch.label !== undefined && (patch.label.trim().length < 2 || patch.label.trim().length > 40)) throw new BadRequestException('the name must be 2 to 40 characters');
    const row = (await this.pool.query(`SELECT system FROM asset_types WHERE code = $1`, [code])).rows[0];
    if (row?.system) throw new ConflictException({ code: 'built_in', message: 'the general ride is built in: pause or resume categories instead' });
    if (patch.active === true && (await this.pauseState()).paused) throw new ConflictException({ code: 'categories_paused', message: 'categories are paused: resume them to switch a category on' });
    if (patch.active === false) {
      const { rows } = await this.pool.query(`SELECT count(*)::int AS n FROM asset_types WHERE active AND code <> $1`, [code]);
      if (rows[0].n === 0) throw new ConflictException({ code: 'last_category', message: 'at least one category must stay switched on, or nobody can book' });
    }
    const { rowCount } = await this.pool.query(
      `UPDATE asset_types SET label = COALESCE($2, label), active = COALESCE($3, active) WHERE code = $1`,
      [code, patch.label?.trim() ?? null, patch.active ?? null],
    );
    if (!rowCount) throw new NotFoundException('category not found');
    await forgetTypes(this.redis);
  }

  /** A driver's vehicle or application may only use a category that is switched on. */
  async assertActive(code: string): Promise<void> {
    const { rows } = await this.pool.query(`SELECT active FROM asset_types WHERE code = $1`, [code]);
    if (!rows[0]) throw new BadRequestException('unknown category');
    if (!rows[0].active) throw new ConflictException({ code: 'category_off', message: 'that category is switched off' });
  }
}
