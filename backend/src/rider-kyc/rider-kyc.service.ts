import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';

/** How the apps are told to treat rider details. Left unset it is "off": nothing is asked, nothing changes. There is no "require": nobody is blocked from booking. */
export type RiderKycMode = 'off' | 'ask';
export const riderKycMode = (): RiderKycMode => (process.env.RIDER_KYC === 'ask' ? 'ask' : 'off');

/** Light rider details: a home address, given freely and withdrawable. No document, no outside check. */
@Injectable()
export class RiderKycService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** What the rider's app shows: whether to ask, and what is already given. The address itself comes back only to its owner. */
  async mine(riderId: string) {
    const row = (await this.pool.query(`SELECT home_address, consented_at FROM rider_kyc WHERE user_id = $1`, [riderId])).rows[0];
    return { mode: riderKycMode(), provided: !!row, homeAddress: row?.home_address ?? null, consentedAt: row?.consented_at ?? null, required: false };
  }

  async save(riderId: string, homeAddress: string, consent: boolean) {
    if (riderKycMode() === 'off') throw new BadRequestException({ code: 'rider_kyc_off', message: 'This is not being collected right now.' });
    if (consent !== true) throw new BadRequestException({ code: 'consent_required', message: 'Please agree to 9jaRide keeping your home address.' });
    const address = homeAddress.trim().replace(/\s+/g, ' ');
    if (address.length < 10) throw new BadRequestException({ code: 'address_too_short', message: 'Enter your full home address (house number, street and area).' });
    await this.pool.query(
      `INSERT INTO rider_kyc (user_id, home_address, consented_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET home_address = EXCLUDED.home_address, consented_at = now(), updated_at = now()`,
      [riderId, address],
    );
    return this.mine(riderId);
  }

  /** The rider takes it back: the row is deleted. */
  async withdraw(riderId: string): Promise<void> {
    await this.pool.query(`DELETE FROM rider_kyc WHERE user_id = $1`, [riderId]);
  }

  /** For staff: what a rider gave. Each look is written to the audit trail by the route. */
  async forStaff(riderId: string) {
    const row = (await this.pool.query(`SELECT k.home_address, k.consented_at, u.full_name, u.phone FROM rider_kyc k JOIN users u ON u.id = k.user_id WHERE k.user_id = $1`, [riderId])).rows[0];
    return row ? { provided: true, name: row.full_name, phone: row.phone, homeAddress: row.home_address, consentedAt: row.consented_at } : { provided: false };
  }
}
