import { summariseDay, DayTrip } from './day-earnings';

const trip = (o: Partial<DayTrip> = {}): DayTrip => ({
  cash: false, totalKobo: 100_000, taxKobo: 3_000, tollKobo: 0, bookingKobo: 0, commissionKobo: 11_640, driverShareKobo: 85_360,
  vehicleKobo: 0, discountKobo: 0, ratePercent: 12, ...o,
});

describe('summariseDay', () => {
  it('a day with no trips is all zeros', () => {
    const d = summariseDay('2026-12-24', [], 0);
    expect(d.trips).toBe(0); expect(d.earnedKobo).toBe(0);
    expect(d.breakdown.find((r) => r.label === 'You earned')!.amountKobo).toBe(0);
  });

  it('You earned is exactly gross - tax - booking fee - service charge', () => {
    const d = summariseDay('2026-12-24', [trip({ bookingKobo: 5_000, commissionKobo: 11_040, driverShareKobo: 80_960 }), trip({ cash: true })], 0);
    const get = (l: string) => d.breakdown.find((r) => r.label.startsWith(l))!.amountKobo;
    expect(get('You earned')).toBe(get('Total gross') - get('LSG Tax') - get('Booking fee') - get('9jaRide service charge'));
    expect(get('Wallet trips') + get('Cash trips')).toBe(get('Total gross'));
  });

  it('the vehicle share comes off after You earned', () => {
    const d = summariseDay('2026-12-24', [trip({ vehicleKobo: 17_072 })], 0);
    expect(d.keptKobo).toBe(85_360 - 17_072);
    expect(d.breakdown.map((r) => r.label)).toEqual(expect.arrayContaining(['Set aside for your vehicle', 'You keep']));
  });

  it('what is taken from the wallet is what the ledger takes on a cash trip (service charge + tax + booking - promo + owner)', () => {
    const d = summariseDay('2026-12-24', [trip({ cash: true, bookingKobo: 2_000, discountKobo: 1_000, vehicleKobo: 500 }), trip()], 0);
    expect(d.hand.find((r) => r.label === 'Taken from wallet')!.amountKobo).toBe(11_640 + 2_000 + 3_000 - 1_000 + 500); // the wallet trip adds nothing
    expect(d.hand.find((r) => r.label === 'Cash in your hand')!.amountKobo).toBe(100_000 - 1_000);
  });

  it('shows the rate only when every trip of the day used the same one', () => {
    expect(summariseDay('d', [trip(), trip()], 0).breakdown.some((r) => r.label.endsWith('· 12%'))).toBe(true);
    expect(summariseDay('d', [trip(), trip({ ratePercent: 10 })], 0).breakdown.some((r) => r.label === '9jaRide service charge')).toBe(true);
  });

  it('the bonus appears only when there is one', () => {
    expect(summariseDay('d', [trip()], 0).hand.some((r) => r.label === 'Trip bonus')).toBe(false);
    expect(summariseDay('d', [trip()], 20_000).hand.find((r) => r.label === 'Trip bonus')!.amountKobo).toBe(20_000);
  });
});
