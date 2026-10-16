import { Pool } from 'pg';

/**
 * The vehicle line of a trip's earnings breakdown, read from the records the ledger postings were made with, so the driver app, the admin
 * portal and the exports all show the same figures. It is one of:
 *   - 'savings'  the driver's own car still being paid for: the share set aside in their Vehicle Payment Savings (never platform revenue);
 *   - 'business' a business vehicle's repayment, paid to the business.
 * A trip has at most one, and none for a fully paid car. It always comes AFTER the platform service charge and the Lagos tax: both are taken
 * out of the fare first, and this is a share of what is left (the driver's share of the trip).
 */
export interface VehicleLine {
  kind: 'savings' | 'business';
  label: string;
  /** The share that applied to this trip, in percent. */
  percent: number;
  amountKobo: number;
  /** Everything set aside or repaid up to and including this trip. */
  cumulativeKobo: number;
  /** What is still to pay after this trip, or null when there is no target (an open-ended business share). */
  outstandingKobo: number | null;
}

export async function vehicleLines(pool: Pool, rideIds: string[]): Promise<Map<string, VehicleLine>> {
  const out = new Map<string, VehicleLine>();
  if (!rideIds.length) return out;
  const savings = await pool.query(
    `SELECT ride_id, bps, amount_kobo, saved_after_kobo, remaining_after_kobo FROM vehicle_payment_contributions WHERE ride_id = ANY($1::uuid[])`, [rideIds],
  );
  for (const r of savings.rows) {
    out.set(r.ride_id, { kind: 'savings', label: 'Vehicle payment savings', percent: r.bps / 100, amountKobo: Number(r.amount_kobo), cumulativeKobo: Number(r.saved_after_kobo), outstandingKobo: Number(r.remaining_after_kobo) });
  }
  const business = await pool.query(
    `SELECT d.ride_id, d.bps, d.amount_kobo, a.target_kobo,
            (SELECT COALESCE(sum(x.amount_kobo), 0) FROM vehicle_deductions x WHERE x.assignment_id = d.assignment_id AND x.id <= d.id)::bigint AS cumulative
       FROM vehicle_deductions d JOIN vehicle_assignments a ON a.id = d.assignment_id WHERE d.ride_id = ANY($1::uuid[])`, [rideIds],
  );
  for (const r of business.rows) {
    const cumulative = Number(r.cumulative);
    out.set(r.ride_id, { kind: 'business', label: 'Business vehicle repayment', percent: r.bps / 100, amountKobo: Number(r.amount_kobo), cumulativeKobo: cumulative, outstandingKobo: r.target_kobo == null ? null : Math.max(0, Number(r.target_kobo) - cumulative) });
  }
  return out;
}
