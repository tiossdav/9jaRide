import { TripStatus } from './fleet-engine-client';

/** Our ride status -> the Fleet Engine trip status it means. Null: nothing to tell Fleet Engine yet (no driver, or not a state it knows). */
export function tripStatusFor(rideStatus: string): TripStatus | null {
  switch (rideStatus) {
    case 'DRIVER_ASSIGNED': return 'ENROUTE_TO_PICKUP';
    case 'DRIVER_ARRIVED': return 'ARRIVED_AT_PICKUP';
    case 'IN_TRANSIT': case 'TRIP_STARTED': return 'ENROUTE_TO_DROPOFF';
    case 'TRIP_COMPLETED': return 'COMPLETE';
    case 'CANCELLED_BY_RIDER': case 'CANCELLED_BY_DRIVER': case 'CANCELLED_BY_SYSTEM': return 'CANCELED';
    default: return null;
  }
}

const FORWARD: TripStatus[] = ['NEW', 'ENROUTE_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'ENROUTE_TO_DROPOFF', 'COMPLETE'];

/**
 * The statuses to send, in order, to take a trip from where Fleet Engine has it to where the ride is now. A trip that is already past a step is never sent back to it
 * and a missed step (the sync was down while the driver tapped twice) is walked through, so Fleet Engine sees a normal journey. A cancel is sent directly.
 */
export function stepsBetween(from: TripStatus | string, to: TripStatus): TripStatus[] {
  if (to === 'CANCELED') return from === 'CANCELED' || from === 'COMPLETE' ? [] : ['CANCELED'];
  const a = FORWARD.indexOf(from as TripStatus);
  const b = FORWARD.indexOf(to);
  if (a < 0 || b <= a) return [];
  return FORWARD.slice(a + 1, b + 1);
}

/** The id a ride's trip has in Fleet Engine: the ride id; a later driver on the same ride (the first one cancelled) gets "-2", "-3"... Under 64 characters, no / : ? , # . */
export const tripIdFor = (rideId: string, assignments: number): string => (assignments > 1 ? `${rideId}-${assignments}` : rideId);
