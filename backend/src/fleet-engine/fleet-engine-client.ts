import { GoogleAuth } from 'google-auth-library';

/**
 * The server's own calls to Google Fleet Engine (making vehicles and trips and moving a trip along), made as the ADMIN service account. Phones never do this: they
 * only ever hold the short tokens from fleet-engine-auth.ts. The admin proves itself with Application Default Credentials, so no key is written in this code: on
 * the server GOOGLE_APPLICATION_CREDENTIALS points to the admin key file (or the platform supplies the identity).
 * https://developers.google.com/maps/documentation/mobility/fleet-engine/essentials/set-up-fleet/security-design
 */
export type TokenProvider = () => Promise<string>;

export class FleetEngineError extends Error {
  /** status is the HTTP status; code is Google's own word for it (NOT_FOUND, ALREADY_EXISTS, PERMISSION_DENIED...). */
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export interface LatLng { lat: number; lng: number }
export type TripStatus = 'NEW' | 'ENROUTE_TO_PICKUP' | 'ARRIVED_AT_PICKUP' | 'ENROUTE_TO_DROPOFF' | 'COMPLETE' | 'CANCELED';

export const FLEET_ENGINE_BASE = 'https://fleetengine.googleapis.com/v1';

/** The admin's access token, from Application Default Credentials (refreshed by the library as it runs out). */
export function adminTokenProvider(): TokenProvider {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
  return async () => {
    const t = await auth.getAccessToken();
    if (!t) throw new Error('no Application Default Credentials for the Fleet Engine admin');
    return t;
  };
}

export class FleetEngineClient {
  constructor(
    readonly providerId: string,
    private readonly token: TokenProvider,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly base: string = FLEET_ENGINE_BASE,
  ) {}

  private async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`${this.base}/providers/${encodeURIComponent(this.providerId)}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string } } & T;
    if (!res.ok) throw new FleetEngineError(res.status, json.error?.status ?? 'UNKNOWN', json.error?.message ?? `Fleet Engine answered ${res.status}`);
    return json;
  }

  getVehicle(id: string) { return this.call('GET', `vehicles/${encodeURIComponent(id)}`); }

  /** A vehicle in Fleet Engine, made OFFLINE: the Driver SDK in the driver's app is what sets it ONLINE and reports where it is. Already there is fine. */
  async ensureVehicle(id: string): Promise<void> {
    try {
      await this.call('POST', `vehicles?vehicleId=${encodeURIComponent(id)}`, { vehicleState: 'OFFLINE', supportedTripTypes: ['EXCLUSIVE'], maximumCapacity: 4, vehicleType: { category: 'AUTO' } });
    } catch (e) {
      if (!(e instanceof FleetEngineError && e.code === 'ALREADY_EXISTS')) throw e;
    }
  }

  /** A trip for one rider, already given to the vehicle. Fleet Engine always starts it as NEW. Already there is fine. */
  async ensureTrip(id: string, t: { vehicleId: string; pickup: LatLng; dropoff: LatLng }): Promise<void> {
    try {
      await this.call('POST', `trips?tripId=${encodeURIComponent(id)}`, {
        tripType: 'EXCLUSIVE', numberOfPassengers: 1, vehicleId: t.vehicleId,
        pickupPoint: { point: { latitude: t.pickup.lat, longitude: t.pickup.lng } },
        dropoffPoint: { point: { latitude: t.dropoff.lat, longitude: t.dropoff.lng } },
      });
    } catch (e) {
      if (!(e instanceof FleetEngineError && e.code === 'ALREADY_EXISTS')) throw e;
    }
  }

  /**
   * Tells Google a trip was completed, which is what Google's mobility billing charges for (one report per successful trip).
   * The billable trip is named by the trip id. Reporting the same trip again is the caller's job to avoid (see the billed_at column).
   * https://developers.google.com/maps/documentation/mobility/fleet-engine/reference/trips/rest/v1/providers.billableTrips
   */
  reportBillableTrip(tripId: string, countryCode = 'NG') {
    return this.call('POST', `billableTrips/${encodeURIComponent(tripId)}:report`, { countryCode, platform: 'SERVER', solutionType: 'ON_DEMAND_RIDESHARING_AND_DELIVERIES' });
  }

  getTrip(id: string) { return this.call<{ tripStatus?: string }>('GET', `trips/${encodeURIComponent(id)}`); }

  setTripStatus(id: string, status: TripStatus) {
    return this.call('PUT', `trips/${encodeURIComponent(id)}?updateMask=tripStatus`, { tripStatus: status });
  }
}
