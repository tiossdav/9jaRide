import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseInterceptors } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Pool } from 'pg';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { AuditCritical, StaffAuditInterceptor } from '../common/audit.interceptor';
import { PG_POOL } from '../common/infra.module';
import { InsufficientFundsError, LedgerService } from '../ledger/ledger.service';
import { LedgerModule } from '../ledger/ledger.module';
import { walletCode } from '../ledger/postings';

export const BONUS_FUND = 'platform:bonus_fund';
type Kind = 'maintenance' | 'referral';

class RuleDto {
  @IsInt() @Min(0) @Max(100_000_000) amountKobo!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) thresholdKm?: number;
  @IsBoolean() active!: boolean;
}
class AwardsQuery {
  @IsOptional() @IsIn(['PENDING', 'PAID', 'REJECTED']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}
class NoteDto { @IsOptional() @IsString() @MaxLength(300) note?: string; }
class FundDto {
  @IsInt() @Min(100) @Max(1_000_000_000_00) amountKobo!: number;
  @IsString() @MaxLength(120) reference!: string;
}
class SourceDto { @IsString() @MaxLength(60) code!: string; }
class NewSourceDto { @IsString() @MinLength(3) @MaxLength(60) name!: string; }
class ApplyDto { @IsString() @MaxLength(20) code!: string; }

const PAGE = 25;
// no 0, O, 1, I or L: a code read out over the phone is not mistaken
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Two bonuses, both paid by a staff member approving them (so none is paid by surprise) out of one separate account, platform:bonus_fund, that is topped up
 * outside the apps:
 *  - maintenance: once, when a driver's qualifying distance (the way to each pickup plus the trip, from the GPS the server kept) reaches 3,500 km. No more after that.
 *  - referral: a person brought in with someone's code finishes their first trip; both get the amount.
 */
@Injectable()
export class BonusService {
  private readonly log = new Logger(BonusService.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly ledger: LedgerService) {}

  // ---------------------------------------------------------------- after a trip

  /** Called once a trip is finished and settled. Never throws: a bonus problem must not touch the trip. */
  async onTripCompleted(rideId: string): Promise<void> {
    try {
      const ride = (await this.pool.query(`SELECT driver_id, rider_id FROM rides WHERE id = $1 AND status = 'TRIP_COMPLETED'`, [rideId])).rows[0];
      if (!ride) return;
      if (ride.driver_id) await this.maintenance(ride.driver_id);
      for (const userId of [ride.rider_id, ride.driver_id]) if (userId) await this.qualifyReferral(userId, rideId);
    } catch (e) {
      this.log.error(`bonus check for ${rideId} failed: ${e}`);
    }
  }

  private async rule(kind: Kind) {
    return (await this.pool.query(`SELECT amount_kobo, threshold_km, active FROM bonus_rules WHERE kind = $1`, [kind])).rows[0] as { amount_kobo: string; threshold_km: number | null; active: boolean } | undefined;
  }

  /** Awards the one maintenance bonus once the driver has reached the distance. Nothing is awarded while the amount is 0 or the rule is off; it is awarded on their next finished trip once an amount is set. */
  async maintenance(driverId: string): Promise<void> {
    const rule = await this.rule('maintenance');
    if (!rule || !rule.active || !rule.threshold_km || Number(rule.amount_kobo) <= 0) return;
    const { rows } = await this.pool.query(
      `SELECT COALESCE(sum(t.pickup_leg_m + t.trip_m), 0)::bigint AS m FROM ride_tracking t JOIN rides r ON r.id = t.ride_id WHERE r.driver_id = $1 AND r.status = 'TRIP_COMPLETED'`, [driverId]);
    if (Number(rows[0].m) < rule.threshold_km * 1000) return;
    // one award per driver, ever: the unique index on (user, milestone) makes a repeat do nothing
    await this.pool.query(
      `INSERT INTO bonus_awards (kind, user_id, milestone, amount_kobo, note) VALUES ('maintenance', $1, 1, $2, $3) ON CONFLICT DO NOTHING`,
      [driverId, rule.amount_kobo, `Maintenance bonus: ${rule.threshold_km.toLocaleString('en-NG')} km reached`]);
  }

  private async qualifyReferral(userId: string, rideId: string): Promise<void> {
    const { rows } = await this.pool.query(
      `UPDATE referrals SET qualified_at = now(), qualifying_ride_id = $2 WHERE referred_id = $1 AND qualified_at IS NULL RETURNING id, referrer_id, referred_id`, [userId, rideId]);
    const ref = rows[0];
    if (!ref) return;
    const rule = await this.rule('referral');
    if (!rule || !rule.active || Number(rule.amount_kobo) <= 0) return;
    for (const [who, note] of [[ref.referrer_id, 'Referral bonus: the person you brought in finished their first trip'], [ref.referred_id, 'Referral bonus: your first trip with a referral code']]) {
      await this.pool.query(`INSERT INTO bonus_awards (kind, user_id, referral_id, amount_kobo, note) VALUES ('referral', $1, $2, $3, $4) ON CONFLICT DO NOTHING`, [who, ref.id, rule.amount_kobo, note]);
    }
  }

  // ---------------------------------------------------------------- the person's side

  /** The person's own code, made the first time it is asked for. */
  async codeFor(userId: string): Promise<string> {
    const existing = (await this.pool.query(`SELECT referral_code FROM users WHERE id = $1`, [userId])).rows[0];
    if (!existing) throw new NotFoundException('user not found');
    if (existing.referral_code) return existing.referral_code as string;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
      try {
        const res = await this.pool.query(`UPDATE users SET referral_code = $2 WHERE id = $1 AND referral_code IS NULL RETURNING referral_code`, [userId, code]);
        if (res.rows[0]) return res.rows[0].referral_code as string;
        return (await this.pool.query(`SELECT referral_code FROM users WHERE id = $1`, [userId])).rows[0].referral_code as string;
      } catch (e: any) {
        if (e?.code !== '23505') throw e; // that code is taken: try another
      }
    }
    throw new ConflictException('could not make a referral code, try again');
  }

  async mine(userId: string) {
    const code = await this.codeFor(userId);
    const rule = await this.rule('referral');
    const [counts] = (await this.pool.query(
      `SELECT count(*)::int AS brought, count(qualified_at)::int AS finished FROM referrals WHERE referrer_id = $1`, [userId])).rows;
    const by = (await this.pool.query(`SELECT 1 FROM referrals WHERE referred_id = $1`, [userId])).rows[0];
    const done = (await this.pool.query(`SELECT 1 FROM rides WHERE (rider_id = $1 OR driver_id = $1) AND status = 'TRIP_COMPLETED' LIMIT 1`, [userId])).rows[0];
    return {
      code, broughtIn: counts.brought, finishedFirstTrip: counts.finished,
      rewardKobo: rule && rule.active ? Number(rule.amount_kobo) : 0,
      /** True while the person could still enter someone else's code: they have none yet and have not finished a trip. */
      canApplyCode: !by && !done,
    };
  }

  /** The person says whose code brought them. Only before their first finished trip, only once, never their own. */
  async apply(userId: string, raw: string): Promise<void> {
    const code = raw.trim().toUpperCase();
    const referrer = (await this.pool.query(`SELECT id FROM users WHERE referral_code = $1`, [code])).rows[0];
    if (!referrer) throw new BadRequestException({ code: 'unknown_code', message: 'That referral code is not right. Check it and try again.' });
    if (referrer.id === userId) throw new BadRequestException({ code: 'own_code', message: 'You cannot use your own code.' });
    if ((await this.pool.query(`SELECT 1 FROM referrals WHERE referred_id = $1`, [userId])).rows[0]) throw new ConflictException({ code: 'already_referred', message: 'A referral code is already saved for you.' });
    if ((await this.pool.query(`SELECT 1 FROM rides WHERE (rider_id = $1 OR driver_id = $1) AND status = 'TRIP_COMPLETED' LIMIT 1`, [userId])).rows[0]) {
      throw new ConflictException({ code: 'too_late', message: 'A referral code can only be added before your first trip.' });
    }
    await this.pool.query(`INSERT INTO referrals (referrer_id, referred_id) VALUES ($1, $2) ON CONFLICT (referred_id) DO NOTHING`, [referrer.id, userId]);
  }

  // ---------------------------------------------------------------- staff

  async summary() {
    const [{ n }] = (await this.pool.query(`SELECT count(*)::int AS n FROM bonus_awards WHERE status = 'PENDING'`)).rows;
    return { pendingCount: n as number, fundBalanceKobo: await this.fundBalance() };
  }

  private async fundBalance(): Promise<number> {
    const client = await this.pool.connect();
    try { return await this.ledger.balanceKobo(client, BONUS_FUND); } finally { client.release(); }
  }

  async rules() {
    const { rows } = await this.pool.query(`SELECT kind, amount_kobo, threshold_km, active, updated_at FROM bonus_rules ORDER BY kind`);
    return rows.map((r) => ({ kind: r.kind as Kind, amountKobo: Number(r.amount_kobo), thresholdKm: r.threshold_km as number | null, active: r.active as boolean, updatedAt: r.updated_at }));
  }

  async setRule(kind: Kind, dto: RuleDto, staffId: string) {
    if (kind === 'maintenance' && !dto.thresholdKm) throw new BadRequestException('the distance is needed for the maintenance bonus');
    const res = await this.pool.query(
      `UPDATE bonus_rules SET amount_kobo = $2, threshold_km = $3, active = $4, updated_by = $5, updated_at = now() WHERE kind = $1 RETURNING kind`,
      [kind, dto.amountKobo, kind === 'maintenance' ? dto.thresholdKm : null, dto.active, staffId]);
    if (!res.rows[0]) throw new NotFoundException('no such bonus');
  }

  async awards(q: { status?: string; page?: number }) {
    const page = Math.max(1, q.page ?? 1);
    const status = q.status ?? null;
    const total = (await this.pool.query(`SELECT count(*)::int AS n FROM bonus_awards WHERE ($1::text IS NULL OR status = $1)`, [status])).rows[0].n as number;
    const { rows } = await this.pool.query(
      `SELECT a.id, a.kind, a.milestone, a.amount_kobo, a.status, a.note, a.created_at, a.decided_at, u.id AS user_id, u.full_name, u.phone, u.role
         FROM bonus_awards a JOIN users u ON u.id = a.user_id WHERE ($1::text IS NULL OR a.status = $1)
        ORDER BY (a.status = 'PENDING') DESC, a.created_at DESC LIMIT $2 OFFSET $3`, [status, PAGE, (page - 1) * PAGE]);
    return {
      total,
      items: rows.map((r) => ({
        id: r.id, kind: r.kind as Kind, milestone: r.milestone, amountKobo: Number(r.amount_kobo), status: r.status, note: r.note, createdAt: r.created_at, decidedAt: r.decided_at,
        user: { id: r.user_id, name: r.full_name, phone: r.phone, role: r.role },
      })),
    };
  }

  /** Pays the award from the bonus account into the person's wallet. Refused, with the figures, while the account holds less than the award. */
  async approve(awardId: string, staffId: string) {
    try {
      await this.ledger.withTransaction(async (client) => {
        const award = (await client.query(`SELECT id, user_id, amount_kobo, status FROM bonus_awards WHERE id = $1 FOR UPDATE`, [awardId])).rows[0];
        if (!award) throw new NotFoundException('award not found');
        if (award.status !== 'PENDING') throw new ConflictException({ code: 'already_decided', message: `This award is already ${String(award.status).toLowerCase()}.` });
        const amount = Number(award.amount_kobo);
        await this.ledger.ensureWallet(client, award.user_id);
        await this.ledger.post(client, {
          kind: 'bonus', reference: awardId, idempotencyKey: `bonus-award:${awardId}`,
          postings: [{ account: BONUS_FUND, amountKobo: -amount }, { account: walletCode(award.user_id), amountKobo: amount }],
        });
        await client.query(`UPDATE bonus_awards SET status = 'PAID', decided_by = $2, decided_at = now() WHERE id = $1`, [awardId, staffId]);
      });
    } catch (e) {
      if (e instanceof InsufficientFundsError) {
        throw new ConflictException({ code: 'bonus_account_low', message: `The bonus account has ₦${(e.availableKobo / 100).toLocaleString('en-NG')} and this award needs ₦${(e.neededKobo / 100).toLocaleString('en-NG')}. Top the account up, then approve it again.`, availableKobo: e.availableKobo, neededKobo: e.neededKobo });
      }
      throw e;
    }
  }

  async reject(awardId: string, staffId: string, note?: string) {
    const res = await this.pool.query(
      `UPDATE bonus_awards SET status = 'REJECTED', decided_by = $2, decided_at = now(), note = COALESCE($3, note) WHERE id = $1 AND status = 'PENDING' RETURNING id`, [awardId, staffId, note?.trim() || null]);
    if (!res.rows[0]) throw new ConflictException({ code: 'already_decided', message: 'This award was already decided, or does not exist.' });
  }

  /** Records money put into the bonus account from outside (a bank transfer to 9jaRide, for example). The reference is kept in the ledger. */
  async fund(amountKobo: number, reference: string) {
    const source = await this.sourceAccount();
    await this.ledger.withTransaction(async (client) => {
      await this.ledger.post(client, {
        kind: 'bonus', reference, idempotencyKey: `bonus-fund:${reference.trim()}`, memo: `Bonus account top-up from ${source}: ${reference.trim()}`,
        postings: [{ account: source, amountKobo: -amountKobo }, { account: BONUS_FUND, amountKobo }],
      }, { allowNegative: [source] });
    });
    return { fundBalanceKobo: await this.fundBalance() };
  }

  // ---------------------------------------------------------------- the account a top-up is taken from

  /** The ledger account a top-up comes out of: what admin chose, platform:cash until then. */
  async sourceAccount(): Promise<string> {
    return (await this.pool.query(`SELECT source_account FROM bonus_settings WHERE id`)).rows[0]?.source_account ?? 'platform:cash';
  }

  /** The accounts a top-up can come from: the platform's own, and any source account staff have added. Never a person's wallet or the bonus account itself. */
  async sources() {
    const chosen = await this.sourceAccount();
    const { rows } = await this.pool.query(
      `SELECT a.code, a.kind, COALESCE((SELECT sum(e.amount_kobo) FROM ledger_entries e WHERE e.account_id = a.id), 0)::bigint AS balance
         FROM ledger_accounts a WHERE (a.code = 'platform:cash' OR a.code LIKE 'source:%') ORDER BY a.code`);
    return rows.map((r) => ({
      code: r.code as string, name: r.code === 'platform:cash' ? 'Platform cash (default)' : String(r.code).replace(/^source:/, '').replace(/-/g, ' '),
      balanceKobo: Number(r.balance), chosen: r.code === chosen,
    }));
  }

  async setSource(code: string, staffId: string) {
    if (!(await this.sources()).some((s) => s.code === code)) throw new BadRequestException({ code: 'unknown_source', message: 'That is not an account a top-up can come from.' });
    await this.pool.query(`UPDATE bonus_settings SET source_account = $1, updated_by = $2, updated_at = now() WHERE id`, [code, staffId]);
  }

  /** A named source account, for example the bank account the bonus money is held in. It is an outside account: it goes negative as it funds the bonus account. */
  async addSource(name: string) {
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (slug.length < 3) throw new BadRequestException('give the account a name of at least 3 letters or numbers');
    const code = `source:${slug}`;
    const res = await this.pool.query(`INSERT INTO ledger_accounts (code, kind, allow_negative) VALUES ($1, 'platform', true) ON CONFLICT (code) DO NOTHING RETURNING code`, [code]);
    if (!res.rows[0]) throw new ConflictException({ code: 'exists', message: 'There is already a source account with that name.' });
    return { code };
  }

  async referrals(page = 1) {
    const total = (await this.pool.query(`SELECT count(*)::int AS n FROM referrals`)).rows[0].n as number;
    const { rows } = await this.pool.query(
      `SELECT f.id, f.created_at, f.qualified_at, a.id AS a_id, a.full_name AS a_name, a.role AS a_role, b.id AS b_id, b.full_name AS b_name, b.role AS b_role
         FROM referrals f JOIN users a ON a.id = f.referrer_id JOIN users b ON b.id = f.referred_id ORDER BY f.created_at DESC LIMIT $1 OFFSET $2`, [PAGE, (Math.max(1, page) - 1) * PAGE]);
    return {
      total,
      items: rows.map((r) => ({ id: r.id, createdAt: r.created_at, finishedFirstTripAt: r.qualified_at, referrer: { id: r.a_id, name: r.a_name, role: r.a_role }, referred: { id: r.b_id, name: r.b_name, role: r.b_role } })),
    };
  }
}

/** The person's side: their code, and entering the code of whoever brought them. */
@Controller('referral')
@Roles('rider', 'driver')
export class ReferralController {
  constructor(private readonly bonus: BonusService) {}

  @Get() mine(@CurrentUser() me: Principal) { return this.bonus.mine(me.id); }

  @Post('apply') @HttpCode(204)
  async apply(@CurrentUser() me: Principal, @Body() dto: ApplyDto) { await this.bonus.apply(me.id, dto.code); }
}

/** Staff: money, so finance and admin. Setting the rules and topping up the account is admin only. */
@Controller('admin/bonus')
@Roles('finance', 'admin')
@UseInterceptors(StaffAuditInterceptor) // every change here moves or sets money: it is written to the activity log
export class AdminBonusController {
  constructor(private readonly bonus: BonusService) {}

  @Get('summary') summary() { return this.bonus.summary(); }
  @Get('rules') rules() { return this.bonus.rules(); }

  @Roles('admin') @Put('rules/:kind') @HttpCode(204)
  async setRule(@CurrentUser() me: Principal, @Param('kind') kind: string, @Body() dto: RuleDto) {
    if (kind !== 'maintenance' && kind !== 'referral') throw new NotFoundException('no such bonus');
    await this.bonus.setRule(kind, dto, me.id);
  }

  @Get('awards') awards(@Query() q: AwardsQuery) { return this.bonus.awards(q); }

  @AuditCritical() @Post('awards/:id/approve') @HttpCode(204)
  async approve(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { await this.bonus.approve(id, me.id); }

  @Post('awards/:id/reject') @HttpCode(204)
  async reject(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) { await this.bonus.reject(id, me.id, dto.note); }

  @AuditCritical() @Roles('admin') @Post('fund') @HttpCode(200)
  fund(@Body() dto: FundDto) { return this.bonus.fund(dto.amountKobo, dto.reference); }

  @Get('referrals') referrals(@Query() q: AwardsQuery) { return this.bonus.referrals(q.page); }

  @Get('sources') sources() { return this.bonus.sources(); }
  @Roles('admin') @Put('source') @HttpCode(204) async setSource(@CurrentUser() me: Principal, @Body() dto: SourceDto) { await this.bonus.setSource(dto.code, me.id); }
  @Roles('admin') @Post('sources') @HttpCode(200) addSource(@Body() dto: NewSourceDto) { return this.bonus.addSource(dto.name); }
}

@Module({ imports: [LedgerModule], controllers: [ReferralController, AdminBonusController], providers: [BonusService], exports: [BonusService] })
export class BonusModule {}
