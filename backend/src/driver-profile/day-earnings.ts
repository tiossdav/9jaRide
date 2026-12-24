/**
 * One driver's money for ONE calendar day (Nigeria time), worked out on the server from each trip's own figures so the apps only
 * display it. Every line below is a sum over that day's trips and nothing else.
 *
 *   You earned = total gross - LSG tax - booking fee - 9jaRide service charge     (a toll stays in it, so it is shown but not taken off)
 *   You keep   = You earned - the share set aside for the vehicle
 *   Taken from wallet (cash trips) = service charge + booking fee + tax - promo + the owner's part  (what the ledger really debits)
 */
export type RowKind = 'plain' | 'minus' | 'plus' | 'total';
export interface DayRow { label: string; amountKobo: number; kind: RowKind }

export interface DayTrip {
  cash: boolean;
  totalKobo: number; taxKobo: number; tollKobo: number; bookingKobo: number; commissionKobo: number;
  /** fare - tax - booking fee - service charge */
  driverShareKobo: number;
  /** the part set aside for the vehicle (owner deduction or savings share) */
  vehicleKobo: number;
  /** the promo the platform paid on the rider's behalf */
  discountKobo: number;
  /** the service-charge rate that applied to this trip, in percent */
  ratePercent: number;
}

export interface DaySummary {
  date: string; trips: number; earnedKobo: number; keptKobo: number; cashKobo: number; walletKobo: number;
  breakdown: DayRow[]; hand: DayRow[];
}

const sum = (xs: DayTrip[], f: (t: DayTrip) => number) => xs.reduce((n, t) => n + f(t), 0);

export function summariseDay(date: string, trips: DayTrip[], bonusKobo: number): DaySummary {
  const cash = trips.filter((t) => t.cash);
  const gross = sum(trips, (t) => t.totalKobo);
  const cashGross = sum(cash, (t) => t.totalKobo);
  const tax = sum(trips, (t) => t.taxKobo);
  const booking = sum(trips, (t) => t.bookingKobo);
  const service = sum(trips, (t) => t.commissionKobo);
  const toll = sum(trips, (t) => t.tollKobo);
  const vehicle = sum(trips, (t) => t.vehicleKobo);
  const earned = sum(trips, (t) => t.driverShareKobo);
  const rates = new Set(trips.map((t) => t.ratePercent));
  const rate = rates.size === 1 ? ` · ${[...rates][0]}%` : ''; // a day that straddles a rate change shows no single percentage

  const breakdown: DayRow[] = [
    { label: 'Total gross', amountKobo: gross, kind: 'plain' },
    { label: 'Wallet trips', amountKobo: gross - cashGross, kind: 'plain' },
    { label: 'Cash trips', amountKobo: cashGross, kind: 'plain' },
    { label: 'LSG Tax', amountKobo: tax, kind: 'minus' },
  ];
  if (booking > 0) breakdown.push({ label: 'Booking fee', amountKobo: booking, kind: 'minus' });
  breakdown.push({ label: `9jaRide service charge${rate}`, amountKobo: service, kind: 'minus' });
  if (toll > 0) breakdown.push({ label: 'Toll fee (already in the gross)', amountKobo: toll, kind: 'plain' });
  breakdown.push({ label: 'You earned', amountKobo: earned, kind: 'total' });
  if (vehicle > 0) {
    breakdown.push({ label: 'Set aside for your vehicle', amountKobo: vehicle, kind: 'minus' });
    breakdown.push({ label: 'You keep', amountKobo: earned - vehicle, kind: 'total' });
  }

  // what the driver holds, and what the ledger took from the wallet because of the cash trips
  const cashHand = cashGross - sum(cash, (t) => t.discountKobo);
  const owed = sum(cash, (t) => t.commissionKobo + t.bookingKobo + t.taxKobo - t.discountKobo + t.vehicleKobo);
  const hand: DayRow[] = [{ label: 'Cash in your hand', amountKobo: cashHand, kind: 'plain' }];
  if (owed >= 0) hand.push({ label: 'Taken from wallet', amountKobo: owed, kind: 'minus' });
  else hand.push({ label: 'Added to wallet', amountKobo: -owed, kind: 'plus' });
  if (bonusKobo > 0) hand.push({ label: 'Trip bonus', amountKobo: bonusKobo, kind: 'plus' });

  return { date, trips: trips.length, earnedKobo: earned, keptKobo: earned - vehicle, cashKobo: cashGross, walletKobo: gross - cashGross, breakdown, hand };
}
