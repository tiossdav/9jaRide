import { Injectable } from '@nestjs/common';
import { Measured } from './fare.calc';
import { FareService, StoredFare } from './fare.service';
import { FleetService } from '../fleet/fleet.service';
import { LedgerService } from '../ledger/ledger.service';
import { splitFare } from '../ledger/postings';
import { PromoService } from '../promo/promo.service';
import { SettingsService } from '../settings/settings.service';
import { VehicleSavingsService } from '../vehicle-savings/vehicle-savings.service';

/**
 * Completing a trip in ONE database transaction: freeze the fare, move the ride to TRIP_COMPLETED, and post the
 * ledger entries. Either all three commit or none do, so a ride can never be "completed" with no money moved,
 * and every step is idempotent so a retry after a crash is safe.
 */
@Injectable()
export class SettlementService {
  constructor(private readonly fares: FareService, private readonly ledger: LedgerService, private readonly settings: SettingsService, private readonly promo: PromoService, private readonly fleet: FleetService, private readonly savings: VehicleSavingsService) {}

  async settleCompletedTrip(rideId: string, measured: Measured): Promise<StoredFare> {
    const finished: { plan: { driverId: string; planId: string } | null } = { plan: null };
    const stored = await this.ledger.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT rider_id, driver_id, status, payment_method, created_at FROM rides WHERE id = $1 FOR UPDATE`,
        [rideId],
      );
      const ride = rows[0];
      if (!ride) throw new Error(`ride ${rideId} not found`);
      if (!ride.driver_id) throw new Error(`ride ${rideId} has no driver`);
      if (!['IN_TRANSIT', 'TRIP_COMPLETED'].includes(ride.status)) {
        throw new Error(`ride ${rideId} cannot be completed from status ${ride.status}`);
      }

      const fare = await this.fares.finalize(client, rideId, measured);

      const moved = await client.query(
        `UPDATE rides SET status = 'TRIP_COMPLETED', updated_at = now() WHERE id = $1 AND status = 'IN_TRANSIT'`,
        [rideId],
      );
      if (moved.rowCount) {
        await client.query(
          `INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id) VALUES ($1, 'IN_TRANSIT', 'TRIP_COMPLETED', $2)`,
          [rideId, ride.driver_id],
        );
      }

      // The commission rules that applied when the ride was booked, so a later change never rewrites a trip in flight.
      const revenue = await this.settings.effective('revenue', ride.created_at, client);
      const discountKobo = await this.promo.settle(client, rideId, fare.totalKobo);
      // Order of the money on a trip: fare, less tax, less the platform's commission = the driver's share. Then, from THAT share only:
      //  - a driver paying toward a vehicle a business or someone else owns has that owner's share taken, or
      //  - a driver still paying for their own car ("payment in progress") has their agreed share set aside in their vehicle savings.
      // A driver is on one arrangement, so at most one of these applies; neither touches the commission or the tax.
      const { driverShare } = splitFare(fare.totalKobo, fare.taxKobo, revenue.commissionBps, revenue.taxBase === 'included');
      const owed = await this.fleet.deductionFor(client, ride.driver_id, driverShare);
      const saving = owed ? null : await this.savings.deductionFor(client, ride.driver_id, driverShare);
      const taken = owed ?? saving;
      const rules = {
        commissionBps: revenue.commissionBps, taxCommissionable: revenue.taxBase === 'included', discountKobo,
        deduction: taken ? { account: taken.account, amountKobo: taken.amountKobo } : undefined,
      };

      // Both paths post under idempotency key `trip:<rideId>`, so replaying settlement cannot pay twice.
      const posted = ride.payment_method === 'wallet'
        ? await this.ledger.completeWalletTrip(client, rideId, ride.rider_id, ride.driver_id, fare.totalKobo, fare.taxKobo, rules)
        : await this.ledger.completeCashTrip(client, rideId, ride.driver_id, fare.totalKobo, fare.taxKobo, rules);
      if (posted && owed) await this.fleet.recordDeduction(client, rideId, ride.driver_id, driverShare, owed);
      // The contribution is written only when this call moved the money (the ledger transaction was new), so a replay adds nothing.
      if (posted && saving) {
        const done = await this.savings.recordContribution(client, rideId, ride.driver_id, driverShare, saving);
        if (done.completedPlanId) finished.plan = { driverId: ride.driver_id, planId: done.completedPlanId };
      }
      return fare;
    });
    // told only after the whole trip has committed
    if (finished.plan) await this.savings.notifyCompleted(finished.plan.driverId, finished.plan.planId);
    return stored;
  }
}
