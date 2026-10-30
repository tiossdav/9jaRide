import { billableTime } from './trip-timing';

const MIN = 60_000;
const base = { startMs: 0, idleS: 0, idleLimitMs: 5 * MIN };

describe('billableTime: how long a trip is billed for', () => {
  it('runs to now when the server knows nothing else', () => {
    expect(billableTime({ ...base, nowMs: 20 * MIN })).toMatchObject({ source: 'now', billableS: 1200 });
  });

  it('stops at arrival: waiting at the destination because End trip would not send is not billed', () => {
    const t = billableTime({ ...base, nowMs: 45 * MIN, arrivedMs: 20 * MIN });
    expect(t).toMatchObject({ source: 'arrival', billableS: 1200 });
  });

  it('uses the driver\'s own tap when the phone saved it offline, but never a time in the future or before the start', () => {
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 25 * MIN })).toMatchObject({ source: 'driver_tap', billableS: 1500 });
    expect(billableTime({ ...base, startMs: 10 * MIN, nowMs: 40 * MIN, endedAtMs: 5 * MIN })).toMatchObject({ source: 'now', billableS: 1800 });
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 90 * MIN })).toMatchObject({ source: 'now', billableS: 2400 });
  });

  it('prefers arrival to the tap, and ignores an "arrival" after the tap', () => {
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 30 * MIN, arrivedMs: 22 * MIN })).toMatchObject({ source: 'arrival', billableS: 1320 });
    expect(billableTime({ ...base, nowMs: 40 * MIN, endedAtMs: 20 * MIN, arrivedMs: 30 * MIN })).toMatchObject({ source: 'driver_tap', billableS: 1200 });
  });

  it('stops 5 minutes after the last reading when the phone went quiet and never arrived', () => {
    const t = billableTime({ ...base, nowMs: 3 * 60 * MIN, anchor: { atMs: 12 * MIN, stillMs: 14 * MIN } });
    expect(t).toMatchObject({ source: 'last_signal', billableS: (14 + 5) * 60 });
  });

  it('does not bill the time the car stood still beyond 5 minutes, both when it has moved on and when it is standing still now', () => {
    // it stood for 9 minutes earlier and the tracker took 4 off as the car moved again
    expect(billableTime({ ...base, nowMs: 30 * MIN, idleS: 240 })).toMatchObject({ billableS: 1800 - 240 });
    // and it has been standing 12 minutes right now, away from the destination
    expect(billableTime({ ...base, nowMs: 20 * MIN, anchor: { atMs: 8 * MIN, stillMs: 20 * MIN } })).toMatchObject({ billableS: 1200 - 7 * 60 });
  });

  it('never goes below zero', () => {
    expect(billableTime({ ...base, nowMs: MIN, idleS: 5000 }).billableS).toBe(0);
  });
});
