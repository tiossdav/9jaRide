import { nairaToKobo, percentOf, roundToNearestTenNaira } from '../common/money';
import { assertBalanced, planBonus, planCashTrip, planTopUp, planWalletTrip } from './postings';

const sum = (ps: { amountKobo: number }[]) => ps.reduce((s, p) => s + p.amountKobo, 0);

describe('money', () => {
  it('takes exactly 10% commission on the observed fare (₦405 on ₦4,050)', () => {
    expect(percentOf(nairaToKobo(4050), 1000)).toBe(nairaToKobo(405));
  });

  it('rounds to the nearest ₦10', () => {
    expect(roundToNearestTenNaira(nairaToKobo(2256.76))).toBe(nairaToKobo(2260));
    expect(roundToNearestTenNaira(nairaToKobo(2255))).toBe(nairaToKobo(2260));
    expect(roundToNearestTenNaira(nairaToKobo(2254.99))).toBe(nairaToKobo(2250));
  });

  it('never produces fractional kobo', () => {
    for (const fare of [1, 7, 333, 99_999, 405_001]) {
      expect(Number.isInteger(percentOf(fare, 1200))).toBe(true);
    }
  });
});

describe('ledger postings', () => {
  it('balances a wallet trip and splits fare minus commission to the driver', () => {
    const fare = nairaToKobo(4050);
    const postings = planWalletTrip('rider', 'driver', fare);
    expect(sum(postings)).toBe(0);
    expect(postings).toContainEqual({ account: 'wallet:rider', amountKobo: -fare });
    expect(postings).toContainEqual({ account: 'wallet:driver', amountKobo: nairaToKobo(3645) });
    expect(postings).toContainEqual({ account: 'platform:commission', amountKobo: nairaToKobo(405) });
  });

  it('balances a cash trip: only the commission moves, from the driver', () => {
    const postings = planCashTrip('driver', nairaToKobo(4050));
    expect(sum(postings)).toBe(0);
    expect(postings).toEqual([
      { account: 'wallet:driver', amountKobo: -nairaToKobo(405) },
      { account: 'platform:commission', amountKobo: nairaToKobo(405) },
    ]);
  });

  it('sends the flat tax to its own account and takes commission on the fare excluding tax (wallet trip)', () => {
    // ₦2,260 fare including ₦30 tax: commission is 10% of ₦2,230 = ₦223; driver gets ₦2,007
    const postings = planWalletTrip('rider', 'driver', nairaToKobo(2260), nairaToKobo(30));
    expect(sum(postings)).toBe(0);
    expect(postings).toContainEqual({ account: 'platform:tax', amountKobo: nairaToKobo(30) });
    expect(postings).toContainEqual({ account: 'platform:commission', amountKobo: nairaToKobo(223) });
    expect(postings).toContainEqual({ account: 'wallet:driver', amountKobo: nairaToKobo(2007) });
  });

  it('makes the cash-trip driver owe commission plus the tax they collected', () => {
    const postings = planCashTrip('driver', nairaToKobo(2260), nairaToKobo(30));
    expect(sum(postings)).toBe(0);
    expect(postings).toContainEqual({ account: 'wallet:driver', amountKobo: -nairaToKobo(253) });
    expect(postings).toContainEqual({ account: 'platform:tax', amountKobo: nairaToKobo(30) });
  });

  it('rejects a tax larger than the fare', () => {
    expect(() => planWalletTrip('r', 'd', 1000, 2000)).toThrow(/tax/);
  });

  it('balances top-ups and bonuses', () => {
    expect(sum(planTopUp('u', 500_000))).toBe(0);
    expect(sum(planBonus('d', 200_000))).toBe(0);
  });

  it('rejects non-integer, zero or negative amounts', () => {
    expect(() => planTopUp('u', 10.5)).toThrow();
    expect(() => planTopUp('u', 0)).toThrow();
    expect(() => planWalletTrip('r', 'd', -5)).toThrow();
  });

  it('assertBalanced rejects an unbalanced set', () => {
    expect(() => assertBalanced([{ account: 'a', amountKobo: -100 }, { account: 'b', amountKobo: 99 }])).toThrow(/unbalanced/);
  });

  it('takes no commission on a toll: it was paid out by the driver and stays in their share', () => {
    // ₦2,260 fare: ₦30 tax and ₦400 toll. Commission is 10% of ₦1,830 = ₦183; the driver gets ₦2,260 - ₦30 - ₦183 = ₦2,047
    const postings = planWalletTrip('rider', 'driver', nairaToKobo(2260), nairaToKobo(30), 1000, false, 0, undefined, nairaToKobo(400));
    expect(sum(postings)).toBe(0);
    expect(postings).toContainEqual({ account: 'platform:commission', amountKobo: nairaToKobo(183) });
    expect(postings).toContainEqual({ account: 'wallet:driver', amountKobo: nairaToKobo(2047) });
  });

  it('keeps the booking fee for the platform and takes the service charge on what is left (the owner\'s worked example)', () => {
    // rider pays ₦4,970 with ₦30 LSG tax; booking fee ₦1,000; service charge 10% of (₦4,940 - ₦1,000) = ₦394; driver ₦3,546
    const wallet = planWalletTrip('rider', 'driver', nairaToKobo(4970), nairaToKobo(30), 1000, false, 0, undefined, 0, nairaToKobo(1000));
    expect(sum(wallet)).toBe(0);
    expect(wallet).toContainEqual({ account: 'platform:commission', amountKobo: nairaToKobo(394) });
    expect(wallet).toContainEqual({ account: 'platform:booking_fee', amountKobo: nairaToKobo(1000) });
    expect(wallet).toContainEqual({ account: 'platform:tax', amountKobo: nairaToKobo(30) });
    expect(wallet).toContainEqual({ account: 'wallet:driver', amountKobo: nairaToKobo(3546) });
    // a cash trip: the driver holds the cash, so owes the service charge, the booking fee and the tax
    const cash = planCashTrip('driver', nairaToKobo(4970), nairaToKobo(30), 1000, false, 0, undefined, 0, nairaToKobo(1000));
    expect(sum(cash)).toBe(0);
    expect(cash).toContainEqual({ account: 'wallet:driver', amountKobo: -nairaToKobo(394 + 1000 + 30) });
  });

  describe('the share of a trip that goes to a vehicle owner', () => {
    const owner = { account: 'owner:o1', amountKobo: 40_000 };
    it('comes out of the driver share of a wallet trip and balances', () => {
      const plain = planWalletTrip('r', 'd', 226_000, 3_000, 1200);
      const withOwner = planWalletTrip('r', 'd', 226_000, 3_000, 1200, false, 0, owner);
      expect(sum(withOwner)).toBe(0);
      const driver = (ps: { account: string; amountKobo: number }[]) => ps.find((p) => p.account === 'wallet:d')!.amountKobo;
      expect(driver(plain) - driver(withOwner)).toBe(40_000);
      expect(withOwner.find((p) => p.account === 'owner:o1')!.amountKobo).toBe(40_000);
    });
    it('is a further debt on a cash trip, because the driver holds the cash', () => {
      const plain = planCashTrip('d', 226_000, 3_000, 1200);
      const withOwner = planCashTrip('d', 226_000, 3_000, 1200, false, 0, owner);
      expect(sum(withOwner)).toBe(0);
      const driver = (ps: { account: string; amountKobo: number }[]) => ps.find((p) => p.account === 'wallet:d')!.amountKobo;
      expect(driver(withOwner) - driver(plain)).toBe(-40_000);
    });
    it('can be the whole of the driver share and no more', () => {
      const share = 226_000 - 3_000 - Math.round((223_000 * 1200) / 10_000);
      expect(sum(planWalletTrip('r', 'd', 226_000, 3_000, 1200, false, 0, { account: 'owner:o1', amountKobo: share }))).toBe(0);
      expect(() => planWalletTrip('r', 'd', 226_000, 3_000, 1200, false, 0, { account: 'owner:o1', amountKobo: share + 1 })).toThrow(/more than/);
      expect(() => planCashTrip('d', 226_000, 3_000, 1200, false, 0, { account: 'owner:o1', amountKobo: share + 1 })).toThrow(/more than/);
    });
  });
});

describe('the wallet and cash example: ₦2,000 in the wallet, then two ₦1,500 trips, no commission', () => {
  const wallet = nairaToKobo(2000), fare = nairaToKobo(1500);
  const balance = (postings: { account: string; amountKobo: number }[], account: string) => postings.filter((p) => p.account === account).reduce((n, p) => n + p.amountKobo, 0);

  it('credits the driver the whole fare on a trip paid from the rider wallet, and takes it from the rider', () => {
    const postings = planWalletTrip('rider', 'driver', fare, 0, 0);
    expect(balance(postings, 'wallet:driver')).toBe(fare);
    expect(balance(postings, 'wallet:rider')).toBe(-fare);
  });
  it('moves nothing into the driver wallet on a cash trip', () => {
    expect(planCashTrip('driver', fare, 0, 0)).toEqual([]);
  });
  it('leaves ₦3,500 in the wallet after one trip of each kind', () => {
    const end = wallet + balance(planWalletTrip('rider', 'driver', fare, 0, 0), 'wallet:driver') + balance(planCashTrip('driver', fare, 0, 0), 'wallet:driver');
    expect(end).toBe(nairaToKobo(3500));
  });
  it('with a commission, a cash trip only ever takes from the driver wallet, never adds to it', () => {
    const postings = planCashTrip('driver', fare, nairaToKobo(30), 1000, false, 0, undefined, 0, nairaToKobo(100));
    expect(balance(postings, 'wallet:driver')).toBeLessThan(0);
  });
});
