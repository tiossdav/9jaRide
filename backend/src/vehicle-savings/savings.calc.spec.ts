import { MAX_SAVINGS_BPS, MIN_SAVINGS_BPS, contributionKobo, planFigures } from './savings.calc';

describe('vehicle payment savings: what one trip contributes', () => {
  it('takes the agreed share of the driver earnings', () => {
    expect(contributionKobo(1_000_000, 2000, 200_000_000)).toBe(200_000); // 20% of N10,000
    expect(contributionKobo(1_000_000, 100, 200_000_000)).toBe(10_000); // 1%
    expect(contributionKobo(1_000_000, 5000, 200_000_000)).toBe(500_000); // 50%
    expect(contributionKobo(1_000_000, 0, 200_000_000)).toBe(0); // 0%: the driver sets nothing aside
  });

  it('rounds down to a whole kobo, never up', () => {
    expect(contributionKobo(999, 2000, 1_000_000)).toBe(199); // 199.8
    expect(contributionKobo(1, 2000, 1_000_000)).toBe(0); // too small to take anything
  });

  it('never takes more than what is still owed, and takes nothing once it is paid', () => {
    expect(contributionKobo(1_000_000, 2000, 50_000)).toBe(50_000); // would have been 200,000
    expect(contributionKobo(1_000_000, 2000, 0)).toBe(0);
  });

  it('never takes more than the driver earned', () => {
    for (const bps of [MIN_SAVINGS_BPS, 2000, MAX_SAVINGS_BPS]) {
      expect(contributionKobo(123_457, bps, Number.MAX_SAFE_INTEGER)).toBeLessThanOrEqual(123_457);
    }
  });

  it('refuses nonsense instead of guessing', () => {
    expect(() => contributionKobo(100.5, 2000, 10)).toThrow(RangeError);
    expect(() => contributionKobo(-1, 2000, 10)).toThrow(RangeError);
    expect(() => contributionKobo(100, 2000, -5)).toThrow(RangeError);
    expect(() => contributionKobo(100, -1, 10)).toThrow(/0%/);
    expect(() => contributionKobo(100, 5001, 10)).toThrow(/50%/);
    expect(() => contributionKobo(100, 50, 10)).toThrow(/1%/); // 0.5% is not a share: 0%, or 1% and up
    expect(() => contributionKobo(100, 20.5, 10)).toThrow(RangeError);
  });

  it('a plan of N2,000,000 at 20% fills up exactly and then stops', () => {
    let remaining = 200_000_000; // N2,000,000 in kobo
    let trips = 0;
    let saved = 0;
    while (remaining > 0) {
      const c = contributionKobo(7_777_777, 2000, remaining); // N77,777.77 earned per trip, an awkward number on purpose
      expect(c).toBeGreaterThan(0);
      saved += c;
      remaining -= c;
      trips++;
      expect(trips).toBeLessThan(1000); // it must finish
    }
    expect(saved).toBe(200_000_000); // exactly the balance, never a kobo over
    expect(contributionKobo(7_777_777, 2000, remaining)).toBe(0);
  });
});

describe('vehicle payment savings: where a plan stands', () => {
  it('works the figures out from what was owed and what was saved', () => {
    expect(planFigures(200_000_000, 15_000_000)).toEqual({ outstandingKobo: 200_000_000, savedKobo: 15_000_000, remainingKobo: 185_000_000, percentPaid: 7 });
  });
  it('shows a finished plan as fully paid and never negative', () => {
    expect(planFigures(100, 100)).toMatchObject({ remainingKobo: 0, percentPaid: 100 });
    expect(planFigures(100, 150)).toMatchObject({ remainingKobo: 0, percentPaid: 100 });
  });
});
