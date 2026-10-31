/**
 * How long a trip is billed for, in seconds. Pure, so every case can be tested without a database.
 *
 * The time a trip is priced on runs from when it started to when the DRIVE ended, by what the server can prove, in this order:
 *  1. arrival: the moment the driver's GPS first reached the destination (the reading's own time, so a batch sent late is right). Waiting there because
 *     End trip would not send is not the rider's cost;
 *  2. the driver's own tap on End trip, when the phone saved it offline and sent it later (never earlier than the start, never in the future);
 *  3. otherwise now.
 * A car standing in traffic is billed like any other minute: the rider is in it. Silent phones do not shorten the trip either (the ride may still be on);
 * what they leave out of the DISTANCE is bridged separately (see rides.service bridgeGaps).
 */
export interface TimingInput {
  nowMs: number;
  startMs: number;
  /** When the driver tapped End trip, as their phone recorded it. */
  endedAtMs?: number;
  /** When the GPS first reached the destination. */
  arrivedMs?: number | null;
}

export type EndSource = 'arrival' | 'driver_tap' | 'now';
export interface Timing { endMs: number; source: EndSource; billableS: number }

export function billableTime(i: TimingInput): Timing {
  let endMs = i.nowMs;
  let source: EndSource = 'now';
  if (i.endedAtMs != null && i.endedAtMs >= i.startMs && i.endedAtMs <= i.nowMs + 60_000) { endMs = Math.min(i.endedAtMs, i.nowMs); source = 'driver_tap'; }
  if (i.arrivedMs != null && i.arrivedMs >= i.startMs && i.arrivedMs <= endMs) { endMs = i.arrivedMs; source = 'arrival'; }
  return { endMs, source, billableS: Math.max(0, Math.round((endMs - i.startMs) / 1000)) };
}
