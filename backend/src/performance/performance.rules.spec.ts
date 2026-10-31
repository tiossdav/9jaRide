import { complianceStatus, completionStatus, cancellationStatus, overallStatus, peerMedian, ratingStatus, revenueStatus } from './performance.rules';

describe('driver performance rules', () => {
  it('judges completion and cancellation, and says "unknown" when there is too little behind them', () => {
    expect(completionStatus(19, 20)).toBe('good');
    expect(completionStatus(16, 20)).toBe('watch');
    expect(completionStatus(10, 20)).toBe('poor');
    expect(completionStatus(2, 3)).toBe('unknown');
    expect(cancellationStatus(1, 20)).toBe('good');
    expect(cancellationStatus(2, 20)).toBe('watch');
    expect(cancellationStatus(5, 20)).toBe('poor');
    expect(cancellationStatus(1, 2)).toBe('unknown');
  });

  it('judges the rolling rating only when it rests on enough ratings', () => {
    expect(ratingStatus(4.8, 40)).toBe('good');
    expect(ratingStatus(4.4, 40)).toBe('watch');
    expect(ratingStatus(3.9, 40)).toBe('poor');
    expect(ratingStatus(5, 4)).toBe('unknown');
    expect(ratingStatus(null, 0)).toBe('unknown');
  });

  it('compares revenue only with drivers in the same area working similar hours', () => {
    const all = [
      { id: 'a', area: '6.5,3.4', hours: 10, revenuePerHour: 1000 }, { id: 'b', area: '6.5,3.4', hours: 12, revenuePerHour: 1200 }, { id: 'c', area: '6.5,3.4', hours: 8, revenuePerHour: 800 },
      { id: 'd', area: '6.5,3.4', hours: 40, revenuePerHour: 9000 }, // works far more hours: not a peer
      { id: 'e', area: '9.0,7.4', hours: 10, revenuePerHour: 5000 }, // another area: not a peer
      { id: 'me', area: '6.5,3.4', hours: 10, revenuePerHour: 600 },
    ];
    expect(peerMedian(all[5], all)).toEqual({ median: 1000, peers: 3 });
    expect(peerMedian({ id: 'x', area: '9.0,7.4', hours: 10 }, all)).toEqual({ median: null, peers: 1 }); // too few peers to say anything
    expect(revenueStatus(0.6)).toBe('watch');
    expect(revenueStatus(0.9)).toBe('good');
    expect(revenueStatus(0.3)).toBe('poor');
    expect(revenueStatus(null)).toBe('unknown');
  });

  it('judges safety and papers apart, and calls a critical safety issue critical whatever else is true', () => {
    const today = '2026-10-30';
    expect(complianceStatus({ sos: 0, safetyReports: 0, distanceFlags: 0, earliestExpiry: '2027-06-01' }, today)).toMatchObject({ status: 'good', critical: false });
    expect(complianceStatus({ sos: 0, safetyReports: 0, distanceFlags: 0, earliestExpiry: '2026-11-15' }, today)).toMatchObject({ status: 'watch', critical: false });
    expect(complianceStatus({ sos: 0, safetyReports: 0, distanceFlags: 0, earliestExpiry: '2026-10-01' }, today)).toMatchObject({ status: 'poor', critical: false });
    expect(complianceStatus({ sos: 0, safetyReports: 0, distanceFlags: 2, earliestExpiry: null }, today)).toMatchObject({ status: 'watch' });
    const c = complianceStatus({ sos: 1, safetyReports: 2, distanceFlags: 0, earliestExpiry: '2027-06-01' }, today);
    expect(c).toMatchObject({ status: 'poor', critical: true });
    expect(c.reasons.join(' ')).toContain('1 SOS alert');
  });

  it('gives one word for the driver: the worst of what is known', () => {
    expect(overallStatus(['good', 'unknown', 'good'])).toBe('good');
    expect(overallStatus(['good', 'watch', 'unknown'])).toBe('watch');
    expect(overallStatus(['good', 'poor', 'watch'])).toBe('poor');
    expect(overallStatus(['unknown', 'unknown'])).toBe('unknown');
  });
});
