/**
 * One driver's money for ONE calendar day (Nigeria time), worked out on the server from each trip's own figures so the apps only
 * display it. Every line below is a sum over that day's trips and nothing else.
 *
 *   You earned = what the driver's trips paid them (fare - LSG tax - booking fee - 9jaRide service charge), split into wallet and cash trips. Those
 *   deductions are not shown. You keep = You earned - the share set aside for the vehicle.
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
  const wallet = trips.filter((t) => !t.cash);
  const vehicle = sum(trips, (t) => t.vehicleKobo);
  const earned = sum(trips, (t) => t.driverShareKobo);
  const cashEarned = sum(cash, (t) => t.driverShareKobo);
  const walletEarned = sum(wallet, (t) => t.driverShareKobo);

  // only the driver's own earnings are added up here: no gross, tax, booking fee or service charge
  const breakdown: DayRow[] = [
    { label: 'Wallet trips earned', amountKobo: walletEarned, kind: 'plain' },
    { label: 'Cash trips earned', amountKobo: cashEarned, kind: 'plain' },
    { label: 'You earned', amountKobo: earned, kind: 'total' },
  ];
  if (vehicle > 0) {
    breakdown.push({ label: 'Set aside for your vehicle', amountKobo: vehicle, kind: 'minus' });
    breakdown.push({ label: 'You keep', amountKobo: earned - vehicle, kind: 'total' });
  }

  // the second card now holds only the trip bonus (empty on a day without one)
  const hand: DayRow[] = [];
  if (bonusKobo > 0) hand.push({ label: 'Trip bonus', amountKobo: bonusKobo, kind: 'plus' });

  return { date, trips: trips.length, earnedKobo: earned, keptKobo: earned - vehicle, cashKobo: cashEarned, walletKobo: walletEarned, breakdown, hand };
}
