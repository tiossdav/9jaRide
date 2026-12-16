import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC, ROLES } from './auth/auth.types';
import { bootApp } from './testing/harness.testing';

// Every route is either public on purpose, or names who may use it. A route that names no role is open to ANY signed-in person (a rider could call it),
// so each of those must be listed here with a reason. A new route that forgets its @Roles fails this test instead of quietly shipping open.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

/** Routes that any signed-in person may use, on purpose. Anything new here needs a reason. */
const OPEN_TO_ANY_SIGNED_IN: Record<string, string> = {
  'AuthController.logoutAll': 'ends the caller\'s own sessions; every kind of account needs it',
  'AuthController.me': 'who am I: the caller\'s own name and role, for every kind of account',
  'FilesController.download': 'the service checks the caller owns the file or is staff, and a staff look is written to the audit trail',
  'RidesController.get': 'the service checks the caller is that ride\'s rider or driver, or staff',
  'RidesController.receipt': 'the service checks the caller is that ride\'s rider or driver, or staff',
};

suite('route access', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  it('has no route that forgets to say who may use it', () => {
    const discovery = h.app.get(DiscoveryService);
    const scanner = new MetadataScanner();
    const reflector = new Reflector();
    const open: string[] = [];
    for (const w of discovery.getControllers()) {
      const proto = w.metatype?.prototype;
      if (!proto) continue;
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name];
        if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const targets = [handler, w.metatype!];
        if (reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) continue;
        if (reflector.getAllAndOverride<string[]>(ROLES, targets)) continue;
        open.push(`${w.metatype!.name}.${name}`);
      }
    }
    expect(open.filter((r) => !(r in OPEN_TO_ANY_SIGNED_IN))).toEqual([]);
    // and the list does not keep routes that have since been given roles
    expect(Object.keys(OPEN_TO_ANY_SIGNED_IN).filter((r) => !open.includes(r))).toEqual([]);
  });
});
