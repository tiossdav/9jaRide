/** A ride category's code, such as 'regular'. The list is data an admin manages (asset_types), not a fixed set. */
export type Category = string;

export const OFFER_TIMEOUT_SECONDS = Number(process.env.OFFER_TIMEOUT_SECONDS ?? 15);
export const SEARCH_WINDOW_SECONDS = Number(process.env.SEARCH_WINDOW_SECONDS ?? 90);
export const SEARCH_RADII_KM = (process.env.SEARCH_RADII_KM ?? '3').split(',').map(Number);

// Redis key layout. Redis holds only live positions, locks and short-lived offers (spec: strict Redis/Postgres split).
export const keys = {
  geo: (category: Category) => `drivers:geo:${category}`,
  driverState: (driverId: string) => `driver:${driverId}:state`, // hash, expires DRIVER_STATE_TTL_SECONDS after the last ping
  driverOffer: (driverId: string) => `driver:${driverId}:offer`, // one open offer per driver
  // The ride a driver is on. Unlike driverState it does not expire after 20 s, so a driver who loses signal on a
  // trip is not put back into matching when their pings resume. A long expiry is only a safety net.
  driverRide: (driverId: string) => `driver:${driverId}:ride`,
  driverNextRide: (driverId: string) => `driver:${driverId}:next-ride`, // the one trip accepted to start after the current one
  driverRideEnd: (driverId: string) => `driver:${driverId}:ride-end`, // "lat,lng" where the current trip in transit ends
  rideOffer: (rideId: string) => `ride:${rideId}:offer`, // driver the ride is currently offered to
  rideAcceptLock: (rideId: string) => `lock:ride:${rideId}:accept`,
  rideAdvanceLock: (rideId: string) => `lock:ride:${rideId}:advance`,
  sweeperLock: 'lock:dispatch:sweeper',
  // Destination Mode ("Preferred Route"): the place a driver chose, as JSON {label, lat, lng}. While it is there the driver is offered only rides going to it.
  destinationMode: (driverId: string) => `driver:${driverId}:destination-mode`,
};

/** How close a ride's drop-off must be to the place a driver chose for it to count as "going there". */
export const DESTINATION_MODE_RADIUS_KM = Number(process.env.DESTINATION_MODE_RADIUS_KM ?? 2);
/** How many times a driver can turn Destination Mode on in one day (Lagos time). */
export const DESTINATION_MODE_DAILY_USES = Number(process.env.DESTINATION_MODE_DAILY_USES ?? 2);

/** Straight-line distance between two points, in km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** How long a driver counts as online after their last location report. The app reports every 10 s, so this survives a missed report or a slow network. */
export const DRIVER_STATE_TTL_SECONDS = Number(process.env.DRIVER_STATE_TTL_SECONDS ?? 45);

export interface DriverPing {
  driverId: string;
  category: Category;
  lat: number;
  lng: number;
  accuracyM?: number;
  speedKmh?: number;
  mockLocation?: boolean;
  /** 0..1 rolling acceptance/cancellation score; lower ranks the driver lower, never blocks them. */
  score?: number;
}

export interface RideRequest {
  riderId: string;
  idempotencyKey: string;
  category: Category;
  paymentMethod: 'cash' | 'wallet';
  pickup: { lat: number; lng: number };
  dropoff: { lat: number; lng: number };
  pickupAddress?: string;
  dropoffAddress?: string;
}

export type AcceptResult =
  | { ok: true; rideId: string }
  | { ok: false; reason: 'offer_expired' | 'not_offered_to_you' | 'ride_taken' | 'driver_busy' };

/** Delivers an offer by WebSocket and high-priority FCM push (the push must work even if the socket is down). */
export interface OfferNotifier {
  sendOffer(driverId: string, offer: { rideId: string; offerId: string; expiresAt: Date; pickupDistanceKm: number }): Promise<void>;
  rideAssigned(riderId: string, driverId: string, rideId: string): Promise<void>;
  noDriverFound(riderId: string, rideId: string): Promise<void>;
}
export const OFFER_NOTIFIER = Symbol('OFFER_NOTIFIER');

/** A driver this close to where their trip ends (km) may be offered, and may accept, one more ride to start after it. */
export const NEXT_TRIP_RADIUS_KM = 1;
