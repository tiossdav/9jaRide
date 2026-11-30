import { FleetEngineClient, FleetEngineError } from './fleet-engine-client';
import { stepsBetween, tripIdFor, tripStatusFor } from './fleet-engine-trip';

describe('ride status to Fleet Engine trip status', () => {
  it('maps each state of a ride, and says nothing for the ones before a driver', () => {
    expect(tripStatusFor('DRIVER_ASSIGNED')).toBe('ENROUTE_TO_PICKUP');
    expect(tripStatusFor('DRIVER_ARRIVED')).toBe('ARRIVED_AT_PICKUP');
    expect(tripStatusFor('IN_TRANSIT')).toBe('ENROUTE_TO_DROPOFF');
    expect(tripStatusFor('TRIP_COMPLETED')).toBe('COMPLETE');
    for (const s of ['CANCELLED_BY_RIDER', 'CANCELLED_BY_DRIVER', 'CANCELLED_BY_SYSTEM']) expect(tripStatusFor(s)).toBe('CANCELED');
    for (const s of ['SCHEDULED', 'REQUESTED', 'SEARCHING_DRIVER', 'NO_DRIVER_FOUND']) expect(tripStatusFor(s)).toBeNull();
  });
  it('walks a trip forward one step at a time, never back, and cancels directly', () => {
    expect(stepsBetween('NEW', 'ENROUTE_TO_DROPOFF')).toEqual(['ENROUTE_TO_PICKUP', 'ARRIVED_AT_PICKUP', 'ENROUTE_TO_DROPOFF']);
    expect(stepsBetween('ARRIVED_AT_PICKUP', 'ENROUTE_TO_DROPOFF')).toEqual(['ENROUTE_TO_DROPOFF']);
    expect(stepsBetween('ENROUTE_TO_DROPOFF', 'ARRIVED_AT_PICKUP')).toEqual([]);
    expect(stepsBetween('ENROUTE_TO_DROPOFF', 'ENROUTE_TO_DROPOFF')).toEqual([]);
    expect(stepsBetween('ENROUTE_TO_PICKUP', 'CANCELED')).toEqual(['CANCELED']);
    expect(stepsBetween('COMPLETE', 'CANCELED')).toEqual([]);
    expect(stepsBetween('CANCELED', 'CANCELED')).toEqual([]);
  });
  it('gives a second driver on the same ride a new trip id, within Fleet Engine id rules', () => {
    const ride = '6f1c2b84-0a43-4d5e-9d6f-0a1b2c3d4e5f';
    expect(tripIdFor(ride, 0)).toBe(ride);
    expect(tripIdFor(ride, 1)).toBe(ride);
    expect(tripIdFor(ride, 2)).toBe(`${ride}-2`);
    expect(tripIdFor(ride, 12).length).toBeLessThanOrEqual(64);
    expect(tripIdFor(ride, 2)).not.toMatch(/[/:?,#*]/);
  });
});

describe('Fleet Engine admin client', () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('calls the right address with the admin token and the fields Fleet Engine requires', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    const c = new FleetEngineClient('proj', async () => 'tok', fake);
    await c.ensureVehicle('veh-1');
    await c.ensureTrip('trip-1', { vehicleId: 'veh-1', pickup: { lat: 6.5, lng: 3.4 }, dropoff: { lat: 6.4, lng: 3.5 } });
    await c.setTripStatus('trip-1', 'ENROUTE_TO_PICKUP');
    expect(calls[0].url).toBe('https://fleetengine.googleapis.com/v1/providers/proj/vehicles?vehicleId=veh-1');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ vehicleState: 'OFFLINE', supportedTripTypes: ['EXCLUSIVE'], maximumCapacity: 4, vehicleType: { category: 'AUTO' } });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(calls[1].url).toBe('https://fleetengine.googleapis.com/v1/providers/proj/trips?tripId=trip-1');
    expect(JSON.parse(calls[1].init.body as string)).toMatchObject({ tripType: 'EXCLUSIVE', vehicleId: 'veh-1', pickupPoint: { point: { latitude: 6.5, longitude: 3.4 } }, dropoffPoint: { point: { latitude: 6.4, longitude: 3.5 } } });
    expect(calls[2].url).toBe('https://fleetengine.googleapis.com/v1/providers/proj/trips/trip-1?updateMask=tripStatus');
    expect(calls[2].init.method).toBe('PUT');
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ tripStatus: 'ENROUTE_TO_PICKUP' });
  });
  it('treats "already exists" as done, and raises every other refusal with Google\'s own word for it', async () => {
    await expect(new FleetEngineClient('p', async () => 't', reply(409, { error: { status: 'ALREADY_EXISTS', message: 'there' } })).ensureVehicle('v')).resolves.toBeUndefined();
    await expect(new FleetEngineClient('p', async () => 't', reply(409, { error: { status: 'ALREADY_EXISTS', message: 'there' } })).ensureTrip('t', { vehicleId: 'v', pickup: { lat: 1, lng: 1 }, dropoff: { lat: 2, lng: 2 } })).resolves.toBeUndefined();
    const denied = new FleetEngineClient('p', async () => 't', reply(403, { error: { status: 'PERMISSION_DENIED', message: 'no' } }));
    await expect(denied.ensureVehicle('v')).rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
    await expect(denied.ensureVehicle('v')).rejects.toBeInstanceOf(FleetEngineError);
  });
});
