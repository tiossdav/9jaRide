/**
 * One way of looking up a driver's licence in the official record. QoreID is one implementation, a stand-in for tests and demos is another.
 *
 * What the provider charges for decides how this is used: an answer of 200 (found) or 404 (not found) is billed, anything else is not. So a lookup is
 * made only for a number that already looks right, only once per driver and number, and an answer of "unavailable" (a timeout, a server fault, their
 * own upstream failing) is asked again later at no cost.
 */
export interface LicenceRecord {
  firstName: string;
  lastName: string;
  /** YYYY-MM-DD, when the record has it. */
  birthdate: string | null;
  expiryDate: string | null;
}

export type LicenceLookup =
  | { outcome: 'found'; record: LicenceRecord; reference: string | null }
  | { outcome: 'not_found'; reference: string | null }
  /** Could not get an answer (timeout, 5xx, token trouble). Not billed; asked again later. */
  | { outcome: 'unavailable'; note: string }
  /** The provider refused the request itself (a 400 and the like). Not billed; asking again would only repeat it. */
  | { outcome: 'rejected'; note: string };

export interface LicenceVerifier {
  readonly name: string;
  lookup(input: { number: string; firstName: string; lastName: string }): Promise<LicenceLookup>;
  /** Admin inspection only: the same look-up with the HTTP status and the provider's own answer as text. */
  lookupDetailed?(input: { number: string; firstName: string; lastName: string }): Promise<{ lookup: LicenceLookup; httpStatus: number | null; body: string | null; photo?: string | null }>;
  /** Admin inspection only (testing): a NIN look-up, answered as the provider sent it. Not every provider has one. */
  inspectNin?(input: { nin: string; firstName: string; lastName: string }): Promise<import('./qoreid.verifier').NinInspection>;
}
export const LICENCE_VERIFIER = Symbol('LICENCE_VERIFIER');

/** The licence number QoreID uses in its own examples, with the person it belongs to in their test data. */
export const QOREID_SAMPLE_LICENCE = { number: '63184876213', firstName: 'Dillon', lastName: 'Bunch' };

const inYears = (n: number) => new Date(Date.now() + n * 365.25 * 86_400_000).toISOString().slice(0, 10);

/**
 * Stands in until a provider is connected, and for tests. It behaves like QoreID's test data:
 *  - the sample number 63184876213 is Dillon Bunch;
 *  - a number ending 404 is not found;
 *  - a number ending 503 is unavailable the first time, then found;
 *  - a number ending 777 is found, but belongs to a different person (a name mismatch);
 *  - any other number is found and belongs to whoever is asking.
 */
export class StubLicenceVerifier implements LicenceVerifier {
  readonly name = 'stub';
  /** Shaped like QoreID's NIN answer (a record): a number ending 404 is not found, any other is found and belongs to whoever is asking. */
  async inspectNin({ nin, firstName, lastName }: { nin: string; firstName: string; lastName: string }): Promise<import('./qoreid.verifier').NinInspection> {
    if (nin.endsWith('404')) return { outcome: 'not_found', httpStatus: 404, reference: `stub-${nin}`, note: null, returned: null };
    return { outcome: 'found', httpStatus: 200, reference: `stub-${nin}`, note: null, returned: { nin, firstname: firstName, lastname: lastName, birthdate: '1990-01-01', gender: 'm' } };
  }
  private readonly asked = new Set<string>();
  async lookup({ number, firstName, lastName }: { number: string; firstName: string; lastName: string }): Promise<LicenceLookup> {
    const reference = `stub-${number}`;
    if (number === QOREID_SAMPLE_LICENCE.number) return { outcome: 'found', reference, record: { firstName: 'Dillon', lastName: 'Bunch', birthdate: '1990-01-01', expiryDate: inYears(2) } };
    if (number.endsWith('404')) return { outcome: 'not_found', reference };
    if (number.endsWith('503') && !this.asked.has(number)) { this.asked.add(number); return { outcome: 'unavailable', note: 'stub outage' }; }
    if (number.endsWith('777')) return { outcome: 'found', reference, record: { firstName: 'Someone', lastName: 'Else', birthdate: '1985-05-05', expiryDate: inYears(1) } };
    return { outcome: 'found', reference, record: { firstName, lastName, birthdate: '1990-01-01', expiryDate: inYears(2) } };
  }
}
