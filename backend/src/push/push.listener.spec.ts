// The push service listens to the database for ride status changes on a connection of its own. These tests use a stand-in for that connection.
jest.mock('pg', () => {
  const { EventEmitter } = require('events');
  class Client extends EventEmitter {
    static instances: Client[] = [];
    static failConnects = 0;
    ended = false;
    queries: string[] = [];
    constructor(_options: unknown) { super(); Client.instances.push(this); }
    async connect() { if (Client.failConnects > 0) { Client.failConnects--; throw new Error('connection refused'); } }
    async query(sql: string) { this.queries.push(sql); return {}; }
    async end() { if (this.ended) return; this.ended = true; this.emit('end'); }
  }
  return { Client, Pool: class {}, types: { setTypeParser: () => undefined, builtins: { DATE: 1082 } } };
});

import { Client } from 'pg';
import { PushService } from './push.service';

const FakeClient = Client as unknown as { instances: (Client & { ended: boolean; queries: string[]; emit: (e: string, ...a: unknown[]) => void })[]; failConnects: number };

describe('the push listener keeps coming back', () => {
  let service: PushService;
  const listen = () => (service as unknown as { listen: () => Promise<void> }).listen();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter: the pauses are exactly 2 s, 4 s, 8 s ...
    FakeClient.instances.length = 0;
    FakeClient.failConnects = 0;
    service = new PushService({} as never, {} as never);
  });
  afterEach(async () => { await service.onModuleDestroy(); jest.useRealTimers(); jest.restoreAllMocks(); });

  it('listens for ride status changes when it starts', async () => {
    await listen();
    expect(FakeClient.instances).toHaveLength(1);
    expect(FakeClient.instances[0].queries).toEqual(['LISTEN ride_status']);
  });

  it('opens a new connection after the old one is lost, and listens again', async () => {
    await listen();
    FakeClient.instances[0].emit('error', new Error('terminating connection due to administrator command'));
    await jest.advanceTimersByTimeAsync(1_900);
    expect(FakeClient.instances).toHaveLength(1); // not yet: it waits 2 seconds
    await jest.advanceTimersByTimeAsync(200);
    expect(FakeClient.instances).toHaveLength(2);
    expect(FakeClient.instances[1].queries).toEqual(['LISTEN ride_status']);
  });

  it('does not give up when the first attempt to come back fails: it tries again, with longer pauses', async () => {
    await listen();
    FakeClient.failConnects = 2; // the database is still down for the next two attempts
    FakeClient.instances[0].emit('error', new Error('lost'));
    await jest.advanceTimersByTimeAsync(2_100);   // attempt 2 fails
    expect(FakeClient.instances).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(3_800);   // not yet: the pause is now 4 s
    expect(FakeClient.instances).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(300);     // attempt 3 fails
    expect(FakeClient.instances).toHaveLength(3);
    await jest.advanceTimersByTimeAsync(8_100);   // the pause is now 8 s; attempt 4 works
    expect(FakeClient.instances).toHaveLength(4);
    expect(FakeClient.instances[3].queries).toEqual(['LISTEN ride_status']);
    // and once it works again the pauses start from the beginning
    FakeClient.instances[3].emit('error', new Error('lost again'));
    await jest.advanceTimersByTimeAsync(2_100);
    expect(FakeClient.instances).toHaveLength(5);
  });

  it('reconnects once when the connection reports the loss twice (an error and then the end)', async () => {
    await listen();
    FakeClient.instances[0].emit('error', new Error('lost'));
    FakeClient.instances[0].emit('end');
    await jest.advanceTimersByTimeAsync(2_100);
    expect(FakeClient.instances).toHaveLength(2);
  });

  it('stops for good when the service is shut down', async () => {
    await listen();
    FakeClient.instances[0].emit('error', new Error('lost'));
    await service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(FakeClient.instances).toHaveLength(1);
  });
});
