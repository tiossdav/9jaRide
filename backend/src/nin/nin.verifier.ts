import { VERIFY_MESSAGES } from '../common/verification-messages';
/** What a NIN check can come back with. "pending" means the provider has not answered yet; it is asked again later. */
export interface NinResult {
  status: 'verified' | 'failed' | 'pending';
  /** Plain words for the driver or staff when it did not pass. */
  reason?: string;
  /** The provider's own reference, kept for disputes. */
  reference?: string;
}

/** One way of checking a National Identification Number. A real provider (Prembly, Smile ID, YouVerify...) is one more class with this one method. */
export interface NinVerifier {
  readonly name: string;
  verify(input: { nin: string; fullName: string; dateOfBirth?: string | null }): Promise<NinResult>;
}
export const NIN_VERIFIER = Symbol('NIN_VERIFIER');

/**
 * Stands in until a provider is connected: NIN_PROVIDER=stub, or unset on a developer's machine and in the tests (NOT on a live service, see
 * NotConnectedNinVerifier below). It accepts any 11-digit number, with two endings reserved for trying the other outcomes: 999 fails, and 000 stays
 * pending the first time and passes on the next check.
 */
export class StubNinVerifier implements NinVerifier {
  readonly name = 'stub';
  private readonly asked = new Set<string>();
  async verify({ nin }: { nin: string }): Promise<NinResult> {
    if (!/^\d{11}$/.test(nin)) return { status: 'failed', reason: VERIFY_MESSAGES.invalidFormat };
    if (nin.endsWith('999')) return { status: 'failed', reason: VERIFY_MESSAGES.notConfirmed, reference: `stub-${nin}` };
    if (nin.endsWith('000') && !this.asked.has(nin)) { this.asked.add(nin); return { status: 'pending', reference: `stub-${nin}` }; }
    return { status: 'verified', reference: `stub-${nin}` };
  }
}

/**
 * What a live service uses while no provider is connected. It checks nothing and says so: every NIN stays "pending" with a note that staff confirm it
 * by hand (the admin's "accept NIN by hand" action). The stand-in above would call every 11-digit number "verified", which on a live service would be
 * a false assurance to the staff who rely on it.
 */
export class NotConnectedNinVerifier implements NinVerifier {
  readonly name = 'not-connected';
  async verify(): Promise<NinResult> {
    return { status: 'pending', reason: VERIFY_MESSAGES.manualReview };
  }
}

/**
 * NIN_PROVIDER=stub picks the stand-in on purpose (a test copy such as staging). Left unset it is the stand-in on a developer's machine and in the tests,
 * but NOT on a live service (NODE_ENV=production), where an unconnected provider must never look like a passed check.
 */
export function ninVerifierFromEnv(env: NodeJS.ProcessEnv = process.env): NinVerifier {
  const which = env.NIN_PROVIDER?.trim().toLowerCase();
  if (which === 'stub') return new StubNinVerifier();
  if (!which) return env.NODE_ENV === 'production' ? new NotConnectedNinVerifier() : new StubNinVerifier();
  throw new Error(`NIN_PROVIDER "${which}" is not available. Add its class in backend/src/nin and register it in ninVerifierFromEnv().`);
}
