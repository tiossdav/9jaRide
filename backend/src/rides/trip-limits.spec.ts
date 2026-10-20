import { TripLimitConfig, limitTrip, tripLimitConfig } from './trip-limits';

const cfg: TripLimitConfig = { enabled: true, maxAverageMps: 100 / 3.6, timeSlackS: 180, distanceSlackM: 300, trailMinPoints: 10, trailRatio: 1.5, trailMinExcessM: 2000 };
const trail = (over: Partial<{ points: number; lengthM: number; coversStart: boolean; fresh: boolean }> = {}) => ({ points: 40, lengthM: 8000, coversStart: true, fresh: true, ...over });

describe('holding a driver\'s numbers against what the server saw', () => {
  it('leaves an honest trip exactly as it is', () => {
    const claimed = { distanceM: 8500, durationS: 1180, waitingS: 60 };
    const r = limitTrip(claimed, { elapsedS: 1200, trail: trail() }, cfg);
    expect(r.measured).toEqual(claimed);
    expect(r.reasons).toEqual([]);
    expect(r.materiallyLowered).toBe(false);
  });

  it('does nothing when switched off, or when the server has nothing to hold the claim against', () => {
    const claimed = { distanceM: 400_000, durationS: 80_000, waitingS: 70_000 };
    expect(limitTrip(claimed, { elapsedS: 5, trail: null }, { ...cfg, enabled: false }).measured).toEqual(claimed);
    // no recorded start and no trail: the claim stands (the after-the-fact check still flags it)
    expect(limitTrip({ distanceM: 400_000, durationS: 5000, waitingS: 0 }, { elapsedS: null, trail: null }, cfg).measured).toEqual({ distanceM: 400_000, durationS: 5000, waitingS: 0 });
  });

  describe('time', () => {
    it('a trip cannot have lasted longer than the server saw it last (with room for a late start, at least 3 minutes or 10%)', () => {
      const r = limitTrip({ distanceM: 5000, durationS: 20_000, waitingS: 0 }, { elapsedS: 1200, trail: null }, cfg);
      expect(r.measured.durationS).toBe(1380); // 1200 + max(180, 120)
      const long = limitTrip({ distanceM: 5000, durationS: 20_000, waitingS: 0 }, { elapsedS: 6000, trail: null }, cfg);
      expect(long.measured.durationS).toBe(6600); // 6000 + 10%
    });

    it('waiting cannot be longer than the trip', () => {
      const r = limitTrip({ distanceM: 5000, durationS: 900, waitingS: 5000 }, { elapsedS: 1000, trail: null }, cfg);
      expect(r.measured.waitingS).toBe(900);
      expect(r.reasons.join(' ')).toMatch(/waiting/);
    });

    it('a car cannot cover more ground than a 100 km/h average allows in that time', () => {
      const r = limitTrip({ distanceM: 500_000, durationS: 1200, waitingS: 0 }, { elapsedS: 1200, trail: null }, cfg);
      expect(r.measured.distanceM).toBe(Math.floor(1380 * (100 / 3.6)) + 300);
      expect(r.materiallyLowered).toBe(true);
      // a fast but honest trip on an expressway passes
      expect(limitTrip({ distanceM: 30_000, durationS: 1200, waitingS: 0 }, { elapsedS: 1200, trail: null }, cfg).measured.distanceM).toBe(30_000);
    });

    it('a start the server saw a moment ago leaves the first seconds of a trip alone', () => {
      expect(limitTrip({ distanceM: 150, durationS: 20, waitingS: 0 }, { elapsedS: 0, trail: null }, cfg).measured).toEqual({ distanceM: 150, durationS: 20, waitingS: 0 });
      expect(limitTrip({ distanceM: 150, durationS: 20, waitingS: 0 }, { elapsedS: -5, trail: null }, cfg).measured.durationS).toBe(20); // a clock a little behind
    });
  });

  describe('the GPS trail', () => {
    it('holds a claim to 1.5 times the trail, or 2 km more than it, whichever allows more', () => {
      expect(limitTrip({ distanceM: 30_000, durationS: 1500, waitingS: 0 }, { elapsedS: 1500, trail: trail({ lengthM: 8000 }) }, cfg).measured.distanceM).toBe(12_000);
      expect(limitTrip({ distanceM: 9000, durationS: 1500, waitingS: 0 }, { elapsedS: 1500, trail: trail({ lengthM: 800 }) }, cfg).measured.distanceM).toBe(2800); // 800 + 2000 beats 800 x 1.5
    });

    it('uses a trail only when it really covers the trip: enough readings, from the start, up to the end', () => {
      const claimed = { distanceM: 20_000, durationS: 1500, waitingS: 0 };
      for (const weak of [trail({ points: 4 }), trail({ coversStart: false }), trail({ fresh: false })]) {
        expect(limitTrip(claimed, { elapsedS: 1500, trail: weak }, cfg).measured.distanceM).toBe(20_000);
      }
      expect(limitTrip(claimed, { elapsedS: 1500, trail: null }, cfg).measured.distanceM).toBe(20_000);
    });

    it('never raises a claim: a trail longer than the claim changes nothing', () => {
      const claimed = { distanceM: 3000, durationS: 600, waitingS: 0 };
      expect(limitTrip(claimed, { elapsedS: 650, trail: trail({ lengthM: 9000 }) }, cfg).measured).toEqual(claimed);
    });
  });

  it('says what it lowered, in words, and reports a small trim as not material', () => {
    const r = limitTrip({ distanceM: 40_000, durationS: 20_000, waitingS: 9000 }, { elapsedS: 1200, trail: trail({ lengthM: 5000 }) }, cfg);
    expect(r.reasons.length).toBeGreaterThanOrEqual(3);
    expect(r.materiallyLowered).toBe(true);
    const trim = limitTrip({ distanceM: 1230, durationS: 1185, waitingS: 0 }, { elapsedS: 1000, trail: null }, cfg);
    expect(trim.measured.durationS).toBe(1180); // five seconds over what the clock allows
    expect(trim.materiallyLowered).toBe(false); // not worth a staff look
  });

  it('reads its settings from the environment, and is on unless TRIP_METRIC_LIMITS=off', () => {
    expect(tripLimitConfig({}).enabled).toBe(true);
    expect(tripLimitConfig({ TRIP_METRIC_LIMITS: 'off' } as NodeJS.ProcessEnv).enabled).toBe(false);
    expect(tripLimitConfig({ TRIP_MAX_AVERAGE_KMH: '72' } as NodeJS.ProcessEnv).maxAverageMps).toBeCloseTo(20, 5);
    expect(tripLimitConfig({ TRIP_MAX_AVERAGE_KMH: 'fast' } as NodeJS.ProcessEnv).maxAverageMps).toBeCloseTo(100 / 3.6, 5); // nonsense falls back
  });
});
