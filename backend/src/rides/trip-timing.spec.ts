import { billableTime } from './trip-timing';

const MIN = 60_000;
const base = { startMs: 0 };

describe('billableTime: how long a trip is billed for', () => {
  it('runs to now when the server knows nothing else', () => {
    expect(billableTime({ ...base, nowMs: 20 * MIN })).toMatchObject({ source: 'now', billableS: 1200 });
  });

  it('stops at arrival: waiting at the destination because End trip would not send is not billed', () => {
    expect(billableTime({ ...base, nowMs: 45 * MIN, arrivedMs: 20 * MIN })).toMatchObject({ source: 'arrival', billableS: 1200 });
  });

  it('uses the driver\'s own tap when the phone saved it offline, but never a time in the future or before the start', () => {
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 25 * MIN })).toMatchObject({ source: 'driver_tap', billableS: 1500 });
    expect(billableTime({ startMs: 10 * MIN, nowMs: 40 * MIN, endedAtMs: 5 * MIN })).toMatchObject({ source: 'now', billableS: 1800 });
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 90 * MIN })).toMatchObject({ source: 'now', billableS: 2400 });
  });

  it('prefers arrival to the tap, and ignores an "arrival" after the tap', () => {
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 30 * MIN, arrivedMs: 22 * MIN })).toMatchObject({ source: 'arrival', billableS: 1320 });
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 20 * MIN, arrivedMs: 30 * MIN })).toMatchObject({ source: 'driver_tap', billableS: 1200 });
  });

  it('never goes below zero', () => {
    expect(billableTime({ startMs: 5 * MIN, nowMs: 5 * MIN }).billableS).toBe(0);
  });
});
