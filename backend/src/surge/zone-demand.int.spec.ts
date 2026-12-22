import { randomUUID } from 'crypto';
import { bootApp } from '../testing/harness.testing';
import { MIN_REQUESTS, recommend, ZoneDemandService } from './zone-demand.service';

const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

describe('recommend', () => {
  it('says nothing when there are too few requests to judge', () => {
    expect(recommend(MIN_REQUESTS - 1, 0)).toBeNull();
  });
  it('steps up with requests per free driver and never passes the fare ceiling', () => {
    expect(recommend(6, 10)).toBe(10_000);
    expect(recommend(10, 6)).toBe(11_000);
    expect(recommend(10, 5)).toBe(12_000);
    expect(recommend(30, 0)).toBe(13_000);
    expect(recommend(30, 0, 12_500)).toBe(12_500);
  });
});

suite('zone demand', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  const square = (lat: number, lng: number, d = 0.01) => [[lat - d, lng - d], [lat - d, lng + d], [lat + d, lng + d], [lat + d, lng - d]];
  const clean = async () => {
    await h.pool.query(`DELETE FROM ride_status_history WHERE ride_id IN (SELECT id FROM rides WHERE ST_DWithin(pickup, ST_SetSRID(ST_MakePoint(7.7, 9.3), 4326)::geography, 500))`);
    await h.pool.query(`DELETE FROM rides WHERE ST_DWithin(pickup, ST_SetSRID(ST_MakePoint(7.7, 9.3), 4326)::geography, 500)`);
  };
  beforeAll(async () => { h = await bootApp(); await clean(); }, 60_000);
  afterAll(async () => { await clean(); await h.pool.query(`DELETE FROM pricing_zones`); await h.close(); });

  it('counts requests and unmet requests inside a zone, records them, and changes no price', async () => {
    await h.pool.query(`DELETE FROM pricing_zones`);
    const admin = await h.staff('admin');
    const zone = (await h.http().post('/admin/pricing-zones').set(h.auth(admin.token))
      .send({ name: 'Demand test', lat: 9.3, lng: 7.7, boundary: square(9.3, 7.7), appliesTo: 'either', multiplier: 1.2, days: [1, 2, 3, 4, 5, 6, 7], startMinute: 0, endMinute: 1440 }).expect(201)).body;
    const rider = await h.login('rider', 'Demand Rider');
    for (let i = 0; i < 6; i++) {
      await h.pool.query(
        `INSERT INTO rides (short_code, rider_id, category, status, payment_method, pickup, dropoff, idempotency_key)
         VALUES ($1, $2, 'regular', $3, 'cash', ST_SetSRID(ST_MakePoint(7.7, 9.3), 4326)::geography, ST_SetSRID(ST_MakePoint(7.71, 9.31), 4326)::geography, $4)`,
        [randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(), rider.id, i < 2 ? 'NO_DRIVER_FOUND' : 'TRIP_COMPLETED', randomUUID()]);
    }
    const list = (await h.http().get('/admin/pricing-zones/demand').set(h.auth(admin.token)).expect(200)).body;
    const mine = list.zones.find((z: { zoneId: string }) => z.zoneId === zone.id);
    expect(mine).toMatchObject({ requests: 6, unmet: 2, driversFree: 0, recommended: 1.3 });
    expect(list.minRequests).toBe(MIN_REQUESTS);
    expect(await h.app.get(ZoneDemandService).record()).toBeGreaterThanOrEqual(1);
    const history = (await h.http().get(`/admin/pricing-zones/${zone.id}/demand`).set(h.auth(admin.token)).expect(200)).body;
    expect(history[0]).toMatchObject({ requests: 6, unmet: 2, recommended: 1.3 });
    expect((await h.http().get('/admin/pricing-zones').set(h.auth(admin.token)).expect(200)).body.zones.find((z: { id: string }) => z.id === zone.id).state).toBe('draft'); // a suggestion, not a change
    const support = await h.staff('support');
    await h.http().get('/admin/pricing-zones/demand').set(h.auth(support.token)).expect(200);
  });
});
