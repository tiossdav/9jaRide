import { adminThresholdKobo } from './adjustments.service';

describe('the amount above which only an admin may approve a manual adjustment', () => {
  it('is ₦50,000 unless someone sets it', () => {
    expect(adminThresholdKobo(undefined)).toBe(5_000_000);
    expect(adminThresholdKobo('')).toBe(5_000_000);
    expect(adminThresholdKobo('   ')).toBe(5_000_000);
  });

  it('takes a sensible number as it is', () => {
    expect(adminThresholdKobo('1000000')).toBe(1_000_000);
    expect(adminThresholdKobo('0')).toBe(0); // every adjustment then needs an admin
    expect(adminThresholdKobo('250000.9')).toBe(250_000);
  });

  it('never lets a setting that is not a number switch the rule off', () => {
    for (const bad of ['abc', 'NaN', '-5', 'Infinity', '5,000,000', '₦50000']) expect(adminThresholdKobo(bad)).toBe(5_000_000);
  });
});
