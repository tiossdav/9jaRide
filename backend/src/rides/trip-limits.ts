import { Measured } from '../fare/fare.calc';

/**
 * What a finished trip is priced on is what the driver's phone says it measured: distance, time and waiting. A phone can be wrong, and a driver can
 * lie, and for a wallet ride every extra metre is charged to the rider. So before a trip is priced the claim is held against what the SERVER saw:
 *
 *  - TIME. The server recorded when the trip started and knows when it is ending. A trip cannot have lasted longer than that (plus a little room for a
 *    start that reached us late), cannot have waited longer than it lasted, and cannot have covered more ground than a car can in that time.
 *  - TRAIL. When the phone sent a reasonable string of GPS readings for the whole trip, the claimed distance cannot be far longer than the length of that
 *    string. Only a trail that really covers the trip is used: one that starts late, stopped early or has only a handful of readings says nothing, and an
 *    honest driver with a bad signal must never be paid less because of it.
 *
 * Everything here only ever LOWERS a claim, never raises it, and only down to a figure an honest trip cannot exceed. Anything lowered is also flagged for staff
 * (the trip checks list) with both numbers, so a wrong cut can be put right with a manual adjustment.
 */
export interface TripEvidence {
  /** Seconds from the server's record of the trip starting to now. Null when the server never recorded a start (an old record): the clock then says nothing. */
  elapsedS: number | null;
  /** The GPS readings the phone sent for this trip, as the server holds them. Null when there are none. */
  trail: { points: number; lengthM: number; coversStart: boolean; fresh: boolean } | null;
}

export interface TripLimitConfig {
  /** Off switch for the test suites that price trips with made-up numbers. Always on in production. */
  enabled: boolean;
  /** The fastest AVERAGE speed over a whole trip that is believed, in metres per second. */
  maxAverageMps: number;
  /** Room, in seconds, for a start that reached the server late or a phone clock that is a little off. */
  timeSlackS: number;
  /** Room, in metres, for readings taken just before the start and just after the end. */
  distanceSlackM: number;
  /** Fewest readings a trail needs before it is used. */
  trailMinPoints: number;
  /** A claim may be this many times the trail's length... */
  trailRatio: number;
  /** ...or this many metres longer than it, whichever allows more. */
  trailMinExcessM: number;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export function tripLimitConfig(env: NodeJS.ProcessEnv = process.env): TripLimitConfig {
  return {
    enabled: env.TRIP_METRIC_LIMITS !== 'off',
    maxAverageMps: num(env.TRIP_MAX_AVERAGE_KMH, 100) / 3.6,
    timeSlackS: num(env.TRIP_TIME_SLACK_S, 180),
    distanceSlackM: num(env.TRIP_DISTANCE_SLACK_M, 300),
    trailMinPoints: num(env.TRAIL_MIN_POINTS, 10),
    trailRatio: num(env.TRIP_TRAIL_RATIO, 1.5),
    trailMinExcessM: num(env.TRIP_TRAIL_MIN_EXCESS_M, 2000),
  };
}

export interface LimitedTrip {
  /** What the trip is priced on. */
  measured: Measured;
  /** True when something material was lowered (more than 100 m or one minute): the trip goes to the staff's list. */
  materiallyLowered: boolean;
  /** In words, for the log and the staff: what was lowered and why. */
  reasons: string[];
}

export function limitTrip(claimed: Measured, evidence: TripEvidence, cfg: TripLimitConfig = tripLimitConfig()): LimitedTrip {
  if (!cfg.enabled) return { measured: claimed, materiallyLowered: false, reasons: [] };
  const reasons: string[] = [];
  let { distanceM, durationS, waitingS } = claimed;

  if (evidence.elapsedS != null) {
    const elapsed = Math.max(0, evidence.elapsedS);
    const maxDuration = Math.ceil(elapsed + Math.max(cfg.timeSlackS, elapsed * 0.1));
    if (durationS > maxDuration) { reasons.push(`the trip lasted at most ${maxDuration} s by the server's clock, not ${durationS} s`); durationS = maxDuration; }
    const maxDistance = Math.floor(maxDuration * cfg.maxAverageMps) + cfg.distanceSlackM;
    if (distanceM > maxDistance) { reasons.push(`${maxDistance} m is the most a car covers in that time, not ${distanceM} m`); distanceM = maxDistance; }
  }
  if (waitingS > durationS) { reasons.push(`waiting cannot be longer than the trip (${durationS} s, not ${waitingS} s)`); waitingS = durationS; }

  const t = evidence.trail;
  if (t && t.points >= cfg.trailMinPoints && t.coversStart && t.fresh) {
    const maxByTrail = Math.floor(Math.max(t.lengthM * cfg.trailRatio, t.lengthM + cfg.trailMinExcessM));
    if (distanceM > maxByTrail) { reasons.push(`the phone's own GPS trail is ${Math.round(t.lengthM)} m long, which allows ${maxByTrail} m, not ${distanceM} m`); distanceM = maxByTrail; }
  }

  const materiallyLowered = claimed.distanceM - distanceM > 100 || claimed.durationS - durationS > 60;
  return { measured: { distanceM, durationS, waitingS }, materiallyLowered, reasons };
}
