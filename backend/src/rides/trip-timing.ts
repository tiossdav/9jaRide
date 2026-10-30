/**
 * How long a trip is billed for, in seconds. Pure, so every case can be tested without a database.
 *
 * The time a trip is priced on runs from when it started to when the DRIVE ended, by what the server can prove, in this order:
 *  1. arrival: the moment the driver's GPS first reached the destination (the reading's own time, so a batch sent late is right). Waiting there because
 *     End trip would not send is not the rider's cost;
 *  2. the driver's own tap on End trip, when the phone saved it offline and sent it later (never earlier than the start, never in the future);
 *  3. the last reading the server saw, plus the idle limit, when the phone went quiet and never arrived;
 *  4. otherwise now.
 * From that, the time the car stood still for longer than the idle limit away from the destination is taken off.
 */
export interface TimingInput {
  nowMs: number;
  startMs: number;
  /** When the driver tapped End trip, as their phone recorded it. */
  endedAtMs?: number;
  /** When the GPS first reached the destination. */
  arrivedMs?: number | null;
  /** The last kept reading, and the latest reading showing the car had not moved from it. */
  anchor?: { atMs: number; stillMs?: number } | null;
  /** Standing-still time already taken off, in seconds. */
  idleS: number;
  idleLimitMs: number;
}

export type EndSource = 'arrival' | 'driver_tap' | 'last_signal' | 'now';
export interface Timing { endMs: number; source: EndSource; billableS: number; idleS: number }

export function billableTime(i: TimingInput): Timing {
  let endMs = i.nowMs;
  let source: EndSource = 'now';
  if (i.endedAtMs != null && i.endedAtMs >= i.startMs && i.endedAtMs <= i.nowMs + 60_000) { endMs = Math.min(i.endedAtMs, i.nowMs); source = 'driver_tap'; }

  const arrived = i.arrivedMs != null && i.arrivedMs >= i.startMs && i.arrivedMs <= endMs ? i.arrivedMs : null;
  if (arrived != null) { endMs = arrived; source = 'arrival'; }
  else if (i.anchor && i.anchor.atMs >= i.startMs) {
    const lastMs = Math.max(i.anchor.atMs, i.anchor.stillMs ?? 0);
    if (endMs - lastMs > i.idleLimitMs) { endMs = lastMs + i.idleLimitMs; source = 'last_signal'; }
  }

  let idleS = i.idleS;
  // the car is still standing where it stopped, away from the destination: the part beyond the limit is not billed either
  if (arrived == null && i.anchor && i.anchor.atMs >= i.startMs) {
    const stood = Math.min(endMs, Math.max(i.anchor.atMs, i.anchor.stillMs ?? 0)) - i.anchor.atMs;
    if (stood > i.idleLimitMs) idleS += Math.round((stood - i.idleLimitMs) / 1000);
  }
  const billableS = Math.max(0, Math.round((endMs - i.startMs) / 1000) - idleS);
  return { endMs, source, billableS, idleS };
}
