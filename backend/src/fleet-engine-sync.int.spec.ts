import { randomUUID } from 'crypto';
import { FleetEngineClient, FleetEngineError } from './fleet-engine/fleet-engine-client';
import { FleetEngineSyncService } from './fleet-engine/fleet-engine-sync.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The copy of our rides into Fleet Engine, against a real Postgres and a pretend Fleet Engine that writes down every call it gets.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('Fleet Engine sync', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  let calls: string[];
  let failWith: Error | null;
  let billFailWith: Error | null;
  let sync: FleetEngineSyncService;

  const fake = {
    ensureVehicle: async (id: string) => { if (failWith) throw failWith; calls.push(`vehicle ${id}`); },
    ensureTrip: async (id: string, t: { vehicleId: string }) => { if (failWith) throw failWith; calls.push(`trip ${id} on ${t.vehicleId}`); },
    reportBillableTrip: async (id: string) => { if (billFailWith) throw billFailWith; calls.push(`bill ${id}`); },
    setTripStatus: async (id: string, s: string) => { if (failWith) throw failWith; calls.push(`status ${id} ${s}`); },
  } as unknown as FleetEngineClient;

  beforeAll(async () => { h = await bootApp(); sync = new FleetEngineSyncService(h.pool, fake); }, 60_000);
  afterAll(async () => { await h.close(); });
  beforeEach(() => { calls = []; failWith = null; billFailWith = null; });

  async function driverWithVehicle(name: string) {
    const d = await h.login('driver', name);
    const vehicleId: string = (await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2) RETURNING id`, [d.id, uniquePlate()])).rows[0].id;
    return { id: d.id as string, vehicleId };
  }
  async function ride(riderId: string, driverId: string | null, status: string) {
    const id: string = (await h.pool.query(
      `INSERT INTO rides (short_code, rider_id, driver_id, category, status, payment_method, pickup, dropoff, idempotency_key)
       VALUES ($1, $2, $3, 'package', $4, 'cash', ST_GeogFromText('POINT(3.3792 6.5244)'), ST_GeogFromText('POINT(3.4 6.45)'), $5) RETURNING id`,
      ['FE' + randomUUID().slice(0, 8), riderId, driverId, status, randomUUID()])).rows[0].id;
    if (driverId) await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id) VALUES ($1, 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', $2)`, [id, driverId]);
    return id;
  }
  const mine = (id: string) => calls.filter((c) => c.includes(id));
  const move = (id: string, status: string) => h.pool.query(`UPDATE rides SET status = $2, updated_at = now() WHERE id = $1`, [id, status]);
  const row = async (id: string) => (await h.pool.query(`SELECT * FROM fleet_engine_sync WHERE ride_id = $1`, [id])).rows[0];

  it('makes the vehicle and the trip when a driver is assigned, and sends each step once as the ride moves on', async () => {
    const rider = await h.login('rider', 'Sync Rider'); const d = await driverWithVehicle('Sync Driver');
    const id = await ride(rider.id, d.id, 'DRIVER_ASSIGNED');
    await sync.runOnce(100000);
    expect(mine(id)).toEqual([`trip ${id} on ${d.vehicleId}`, `status ${id} ENROUTE_TO_PICKUP`]);
    expect(calls).toContain(`vehicle ${d.vehicleId}`);
    expect((await row(id)).synced_status).toBe('ENROUTE_TO_PICKUP');
    calls = []; await sync.runOnce(100000);
    expect(mine(id)).toEqual([]); // nothing changed, nothing sent
    await move(id, 'DRIVER_ARRIVED'); await sync.runOnce(100000);
    await move(id, 'IN_TRANSIT'); await sync.runOnce(100000);
    await move(id, 'TRIP_COMPLETED'); await sync.runOnce(100000);
    expect(mine(id)).toEqual([`status ${id} ARRIVED_AT_PICKUP`, `status ${id} ENROUTE_TO_DROPOFF`, `status ${id} COMPLETE`]);
    expect((await row(id)).synced_status).toBe('COMPLETE');
    calls = []; await sync.runOnce(100000);
    expect(mine(id)).toEqual([]); // a finished trip is left alone
  });

  it('walks through the steps it missed when the ride is already further on the first time it is seen', async () => {
    const rider = await h.login('rider', 'Late Rider'); const d = await driverWithVehicle('Late Driver');
    const id = await ride(rider.id, d.id, 'IN_TRANSIT');
    await sync.runOnce(100000);
    expect(mine(id)).toEqual([`trip ${id} on ${d.vehicleId}`, `status ${id} ENROUTE_TO_PICKUP`, `status ${id} ARRIVED_AT_PICKUP`, `status ${id} ENROUTE_TO_DROPOFF`]);
  });

  it('cancels the trip when the ride is cancelled, and never invents a trip for a ride Fleet Engine did not see', async () => {
    const rider = await h.login('rider', 'Cancel Rider'); const d = await driverWithVehicle('Cancel Driver');
    const id = await ride(rider.id, d.id, 'DRIVER_ASSIGNED');
    await sync.runOnce(100000);
    await move(id, 'CANCELLED_BY_RIDER'); await sync.runOnce(100000);
    expect(mine(id)).toEqual([`trip ${id} on ${d.vehicleId}`, `status ${id} ENROUTE_TO_PICKUP`, `status ${id} CANCELED`]);
    const d2 = await driverWithVehicle('Unseen Driver');
    const unseen = await ride(rider.id, d2.id, 'TRIP_COMPLETED');
    calls = []; await sync.runOnce(100000);
    expect(mine(unseen)).toEqual([]);
  });

  it('closes the first driver\'s trip and opens a new one when another driver takes over the ride', async () => {
    const rider = await h.login('rider', 'Swap Rider'); const a = await driverWithVehicle('First Driver'); const b = await driverWithVehicle('Second Driver');
    const id = await ride(rider.id, a.id, 'DRIVER_ASSIGNED');
    await sync.runOnce(100000);
    await h.pool.query(`UPDATE rides SET driver_id = NULL, status = 'SEARCHING_DRIVER', updated_at = now() WHERE id = $1`, [id]);
    await sync.runOnce(100000);
    expect((await row(id)).synced_status).toBe('CANCELED');
    await h.pool.query(`UPDATE rides SET driver_id = $2, status = 'DRIVER_ASSIGNED', updated_at = now() WHERE id = $1`, [id, b.id]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id) VALUES ($1, 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', $2)`, [id, b.id]);
    await sync.runOnce(100000);
    expect(mine(id)).toEqual([`trip ${id} on ${a.vehicleId}`, `status ${id} ENROUTE_TO_PICKUP`, `status ${id} CANCELED`, `trip ${id}-2 on ${b.vehicleId}`, `status ${id}-2 ENROUTE_TO_PICKUP`]);
    expect((await row(id)).trip_id).toBe(`${id}-2`);
  });

  it('never touches the ride when Fleet Engine fails, writes the failure down, and tries again later', async () => {
    const rider = await h.login('rider', 'Down Rider'); const d = await driverWithVehicle('Down Driver');
    const id = await ride(rider.id, d.id, 'DRIVER_ASSIGNED');
    failWith = new FleetEngineError(503, 'UNAVAILABLE', 'Fleet Engine is down');
    await expect(sync.runOnce(100000)).resolves.toBeGreaterThan(0); // no exception reaches the caller
    const failed = await row(id);
    expect(failed.attempts).toBe(1);
    expect(failed.last_error).toMatch(/UNAVAILABLE/);
    expect(new Date(failed.next_try_at).getTime()).toBeGreaterThan(Date.now());
    expect((await h.pool.query(`SELECT status FROM rides WHERE id = $1`, [id])).rows[0].status).toBe('DRIVER_ASSIGNED'); // the ride itself is untouched
    failWith = null; calls = [];
    await sync.runOnce(100000);
    expect(mine(id)).toEqual([]); // still waiting out the delay
    await h.pool.query(`UPDATE fleet_engine_sync SET next_try_at = now() WHERE ride_id = $1`, [id]);
    await sync.runOnce(100000);
    expect(mine(id)).toEqual([`trip ${id} on ${d.vehicleId}`, `status ${id} ENROUTE_TO_PICKUP`]);
    expect((await row(id)).attempts).toBe(0);
  });

  it('reports a completed trip to Google for billing once, never a cancelled one, and tries again after a failure', async () => {
    const bill = new FleetEngineSyncService(h.pool, fake, true);
    const rider = await h.login('rider', 'Bill Rider'); const d = await driverWithVehicle('Bill Driver');
    const done = await ride(rider.id, d.id, 'DRIVER_ASSIGNED'); await bill.runOnce(100000);
    await move(done, 'TRIP_COMPLETED'); await bill.runOnce(100000);
    expect(mine(done).filter((c) => c.startsWith('bill'))).toEqual([`bill ${done}`]);
    expect((await row(done)).billed_at).not.toBeNull();
    calls = []; await bill.runOnce(100000);
    expect(mine(done)).toEqual([]); // reported once, not again

    const d2 = await driverWithVehicle('Bill Driver 2');
    const cancelled = await ride(rider.id, d2.id, 'DRIVER_ASSIGNED'); await bill.runOnce(100000);
    await move(cancelled, 'CANCELLED_BY_RIDER'); await bill.runOnce(100000);
    expect(mine(cancelled).some((c) => c.startsWith('bill'))).toBe(false);

    const d3 = await driverWithVehicle('Bill Driver 3');
    const flaky = await ride(rider.id, d3.id, 'DRIVER_ASSIGNED'); await bill.runOnce(100000);
    billFailWith = new FleetEngineError(503, 'UNAVAILABLE', 'try later');
    await move(flaky, 'TRIP_COMPLETED'); await bill.runOnce(100000);
    const failed = await row(flaky);
    expect(failed.billed_at).toBeNull(); expect(failed.bill_attempts).toBe(1); expect(failed.bill_error).toContain('UNAVAILABLE');
    billFailWith = null; calls = [];
    await bill.runOnce(100000);
    expect(mine(flaky)).toEqual([]); // still waiting out the delay
    await h.pool.query(`UPDATE fleet_engine_sync SET bill_next_at = now() WHERE ride_id = $1`, [flaky]);
    await bill.runOnce(100000);
    expect(mine(flaky)).toEqual([`bill ${flaky}`]);
    expect((await row(flaky)).billed_at).not.toBeNull();
  });

  it('never reports anything for billing unless billing is switched on', async () => {
    const rider = await h.login('rider', 'NoBill Rider'); const d = await driverWithVehicle('NoBill Driver');
    const id = await ride(rider.id, d.id, 'DRIVER_ASSIGNED'); await sync.runOnce(100000);
    await move(id, 'TRIP_COMPLETED'); await sync.runOnce(100000);
    expect(mine(id).some((c) => c.startsWith('bill'))).toBe(false);
    expect((await row(id)).billed_at).toBeNull();
  });
});
