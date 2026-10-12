import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MONTHS, TrendChart, nairaAxis, niceScale, smoothPath } from './charts';
import { targetProgress } from './pages/Dashboard';

describe('the vertical axis', () => {
  it('uses round steps that always cover the highest value', () => {
    expect(niceScale(50).ticks).toEqual([0, 15, 30, 45, 60]); // the reference chart's own scale
    expect(niceScale(4).ticks).toEqual([0, 1, 2, 3, 4]);
    expect(niceScale(100).ticks).toEqual([0, 25, 50, 75, 100]);
    for (const max of [1, 7, 33, 61, 99, 480, 1234]) expect(niceScale(max).max).toBeGreaterThanOrEqual(max);
  });

  it('shows a sensible empty scale when there is nothing to chart, and never fractions of a trip', () => {
    expect(niceScale(0).ticks).toEqual([0, 1, 2, 3, 4]);
    expect(niceScale(0, 4, false, 2_500_000).ticks).toEqual([0, 2_500_000, 5_000_000, 7_500_000, 10_000_000]);
    expect(niceScale(2).ticks.every(Number.isInteger)).toBe(true);
  });

  it('writes naira the way the reference does', () => {
    expect([0, 2_500_000, 5_000_000, 7_500_000, 10_000_000].map(nairaAxis)).toEqual(['₦0', '₦25k', '₦50k', '₦75k', '₦100k']);
    expect(nairaAxis(525_000)).toBe('₦5.3k');
    expect(nairaAxis(150_000_000)).toBe('₦1.5M');
  });
});

describe('the smooth line', () => {
  it('passes through every point and never dips below a flat stretch of zeros', () => {
    const pts = [0, 0, 0, 10, 50, 10, 0, 0].map((v, i) => ({ x: i * 10, y: 100 - v }));
    const d = smoothPath(pts);
    expect(d.startsWith('M0.00 100.00')).toBe(true);
    expect((d.match(/C/g) ?? []).length).toBe(pts.length - 1);
    // every control point stays between the baseline and the peak, so the curve cannot overshoot below zero
    const ys = [...d.matchAll(/C[^C]*/g)].flatMap((m) => m[0].slice(1).trim().split(/\s+/).filter((_, i) => i % 2 === 1).map(Number));
    expect(Math.max(...ys)).toBeLessThanOrEqual(100.0001);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(50 - 0.0001);
  });
});

describe('today against the daily target', () => {
  it('measures progress, caps the bar at full, and copes with no target', () => {
    expect(targetProgress(5_250_00, 18_900_00)).toEqual({ percent: 28, barPercent: 28 });
    expect(targetProgress(40_000_00, 20_000_00)).toEqual({ percent: 200, barPercent: 100 });
    expect(targetProgress(0, 20_000_00)).toEqual({ percent: 0, barPercent: 0 });
    expect(targetProgress(100, 0)).toBeNull();
    expect(targetProgress(100, undefined)).toBeNull();
    expect(targetProgress(100, Number.NaN)).toBeNull();
  });
});

describe('the monthly chart', () => {
  it('shows all twelve months, every series in the legend, and an empty month as zero', () => {
    render(<TrendChart label="Monthly trips" series={[
      { key: 'cancelled', label: 'Canceled', color: 'red', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0] },
      { key: 'completed', label: 'Completed', color: 'gold', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0] },
      { key: 'total', label: 'Total Trips', color: 'green', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0] },
    ]} />);
    expect(MONTHS).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
    for (const m of MONTHS) expect(screen.getByText(m)).toBeInTheDocument();
    for (const l of ['Canceled', 'Completed', 'Total Trips']) expect(screen.getByText(l)).toBeInTheDocument();
    expect(document.querySelectorAll('path[data-series]')).toHaveLength(3);
  });
});
