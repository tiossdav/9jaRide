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

  it('adds up only the driver\'s earnings, with no gross, tax, booking fee or service charge shown', () => {
    const d = summariseDay('2026-12-24', [trip({ bookingKobo: 5_000, commissionKobo: 11_040, driverShareKobo: 80_960 }), trip({ cash: true })], 0);
    const get = (l: string) => d.breakdown.find((r) => r.label.startsWith(l))!.amountKobo;
    expect(get('You earned')).toBe(get('Wallet trips earned') + get('Cash trips earned'));
    expect(get('Wallet trips earned')).toBe(80_960); expect(get('Cash trips earned')).toBe(85_360);
    expect(d.breakdown.map((r) => r.label).join('|')).not.toMatch(/gross|tax|Booking|service charge/i);
    expect(d.hand).toEqual([]); // no cash-in-hand or wallet-deduction lines
  });

  it('the vehicle share comes off after You earned', () => {
    const d = summariseDay('2026-12-24', [trip({ vehicleKobo: 17_072 })], 0);
    expect(d.keptKobo).toBe(85_360 - 17_072);
    expect(d.breakdown.map((r) => r.label)).toEqual(expect.arrayContaining(['Set aside for your vehicle', 'You keep']));
  });

  it('the bonus appears only when there is one', () => {
    expect(summariseDay('d', [trip()], 0).hand.some((r) => r.label === 'Trip bonus')).toBe(false);
    expect(summariseDay('d', [trip()], 20_000).hand.find((r) => r.label === 'Trip bonus')!.amountKobo).toBe(20_000);
  });
});
