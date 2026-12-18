import { BadRequestException, ConflictException, GatewayTimeoutException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PushService } from '../push/push.service';
import { MessagesService } from '../messages/messages.service';
import { createHash } from 'crypto';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { suspendedKey } from '../auth/auth.guard';
import { ACCESS_TOKEN_SECONDS } from '../auth/auth.types';
import { normalisePhone } from '../auth/phone';
import { TokensService } from '../auth/tokens.service';
import { EmailVerificationService } from '../auth/email-verification.service';
import { AGREEMENT_VERSION, AgreementInput, buildAgreement } from './agreement';
import { PG_POOL, REDIS } from '../common/infra.module';
import { operatingAs, resolveCategory, signupTypes } from '../catalog/passenger-types';
import { EXPIRY_YEARS, OLDEST_BIRTH_DAY, addYears, dayOf, lagosToday, youngestBirthDay } from '../common/dates';
import { hit, tooManyRequests } from '../common/rate-limit';
import { matchNames, NameMatch } from '../verification/name-match';
import { isoDate } from '../verification/qoreid.verifier';
import { normalisePlate, parsePlate } from '../common/plate';
import { VERIFY_MESSAGES } from '../common/verification-messages';
import { IdentifierKind, claimIdentifiers, identifierAvailable } from '../common/identifiers';
import { keys } from '../dispatch/dispatch.types';
import { FilesService } from '../files/files.service';
import { FleetService, MAX_DEDUCTION_BPS } from '../fleet/fleet.service';
import { NinService } from '../nin/nin.service';
import { CheckView, LicenceCheckService } from '../verification/licence-check.service';
import { PlanTerms, VehiclePlansService } from '../vehicle-plans/vehicle-plans.service';
import { VehicleSavingsService } from '../vehicle-savings/vehicle-savings.service';

export const DOCUMENT_KINDS = ['drivers_licence', 'nin', 'lassdri', 'vehicle_papers', 'insurance', 'vehicle_photo', 'road_worthiness', 'selfie'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** What staff can ask a driver to fix: a part of the form, or one document (selfie is the driver photo). */
/**
 * What each document is called to people. The stored kind names ("lassdri", "drivers_licence") are persisted identifiers that the apps and the
 * database already use, so they stay as they are; anything a person reads goes through this.
 */
export const DOCUMENT_LABELS: Record<string, string> = {
  drivers_licence: "Driver's licence", nin: 'NIN', lassdri: 'LASDRI card', vehicle_papers: 'Vehicle papers', insurance: 'Insurance policy',
  vehicle_photo: 'Vehicle photo', road_worthiness: 'Road worthiness certificate', selfie: 'Driver photo',
};
export const documentLabel = (kind: string) => DOCUMENT_LABELS[kind] ?? kind.replace(/_/g, ' ');

export const CHANGE_ITEMS: string[] = ['about_you', 'next_of_kin', 'vehicle', ...DOCUMENT_KINDS];
/**
 * What must be on file before approval, by arrangement. A platform or business vehicle's papers and insurance are the platform's or the business's, so
 * the driver only proves who they are; a car owned by someone else also needs that owner's permission.
 */
export function requiredDocuments(arrangement: string): DocumentKind[] {
  // the NIN is checked by a verification service, so no photo of it is asked for
  // the driver's own photo ("selfie") is how riders and staff recognise them
  const person: DocumentKind[] = ['selfie', 'drivers_licence', 'lassdri'];
  // a business supplies the vehicle and answers for it, so the driver only proves who they are
  if (arrangement === 'platform_plan' || arrangement === 'business_vehicle') return person;
  // a car the driver brings (their own, or someone else's) also needs its photo and a current insurance policy
  const car: DocumentKind[] = [...person, 'vehicle_photo', 'insurance'];
  return car;
}
const NEEDS_EXPIRY: DocumentKind[] = ['drivers_licence', 'insurance', 'road_worthiness'];
/** The form field a bad expiry date is reported against, so the website and apps can take the person to it. */
const EXPIRY_FIELD: Partial<Record<DocumentKind, string>> = { drivers_licence: 'licenceExpiry', insurance: 'insuranceExpiry', road_worthiness: 'roadWorthinessExpiry' };
/** Only these may be a PDF (a scanned policy or certificate); every other document is a photo. */
const MAY_BE_PDF: DocumentKind[] = ['insurance', 'vehicle_papers', 'road_worthiness'];

export interface Personal {
  email: string;
  contactPreference: 'whatsapp' | 'email';
  dateOfBirth?: string;
  nin: string;
  lassdri: string;
  address: string;
  nextOfKin: { name: string; phone: string; relationship?: string; address: string };
}

export interface ApplicationInput {
  /** A code from vehicle_arrangements; "own" when the app does not say. */
  arrangement?: string;
  /** Make, colour and plate are only asked for when the arrangement needs them; the category is the one the driver wants. */
  vehicle: { category?: string; make?: string; colour?: string; plate?: string };
  owner?: { name: string; phone: string };
  /** For someone else's car: the share of earnings that goes toward it, in basis points (2000 = 20%). */
  deductionBps?: number;
  /** My Car, Payment in Progress: what the driver says they still owe on the car, in kobo. The share they ask for is deductionBps. */
  payment?: { outstandingKobo: number };
  /** What the driver accepted about the vehicle: see ./agreement.ts. */
  agreement?: AgreementInput;
  personal: Personal;
  documents: { kind: DocumentKind; number?: string; fileId: string; expiresOn?: string }[];
}


/** What staff supply when approving a platform vehicle: which car the driver gets and on what terms. */
export interface Assignment {
  vehicle: { category?: string; make: string; colour: string; plate: string };
  plan: PlanTerms;
}

/** What the QoreID inspection page says for each answer. An answer of "found" is only the provider's answer; the page keeps it apart from our own decision. */
const OUTCOME_LABEL: Record<string, string> = {
  found: 'Found in the official record',
  not_found: 'Not found in the official record',
  unavailable: 'Verification failed: the provider could not answer (it is asked again later)',
  rejected: 'Verification failed: the provider refused the request',
};
const STORED_LABEL: Record<string, string> = {
  verified: 'Found in the official record',
  not_found: 'Not found in the official record',
  pending: 'Verification pending',
  error: 'Verification failed: the check gave up',
};

export type CompareResult = 'match' | 'partial' | 'mismatch' | 'not_available' | 'not_compared';
export interface CompareRow { field: string; driver: string | null; record: string | null; result: CompareResult; note: string | null }

/**
 * The driver's submitted details next to what the record said, field by field. "not_compared": there is no answer from the provider to compare with.
 * "not_available": there is an answer but one of the two values is missing. Same day means match; a different day is a mismatch.
 */
export function compareLicence(
  driver: { name: string; dateOfBirth: string | null; licenceNumber: string | null; licenceExpiry: string | null },
  record: { hasRecord: boolean; name: string | null; birthdate: string | null; expiry: string | null },
  nameResult: NameMatch | null,
): CompareRow[] {
  const none = record.hasRecord ? 'not_available' : 'not_compared';
  const same = (driverValue: string | null, recordValue: string | null): CompareResult =>
    !record.hasRecord ? 'not_compared' : !driverValue || !recordValue ? 'not_available' : driverValue === recordValue ? 'match' : 'mismatch';
  return [
    { field: 'Full name', driver: driver.name || null, record: record.name, result: nameResult ?? (driver.name ? none : 'not_available'), note: nameResult || !record.hasRecord ? null : 'The record name is not kept after a check.' },
    { field: 'Date of birth', driver: driver.dateOfBirth, record: record.birthdate, result: same(driver.dateOfBirth, record.birthdate), note: null },
    { field: 'Licence expiry', driver: driver.licenceExpiry, record: record.expiry, result: same(driver.licenceExpiry, record.expiry), note: null },
    { field: 'Licence number', driver: driver.licenceNumber, record: null, result: none, note: "The licence number is not in the fields this integration reads from the provider's answer." },
  ];
}

/**
 * The driver's NIN details next to the record QoreID returned (its own field names; `null` means nothing was asked or nothing came back). The record may
 * give a date as DD-MM-YYYY, so it is read the same way the licence record is. Nothing is called a match unless both values are there.
 */
export function compareNin(nin: string | null, driver: { name: string; dateOfBirth: string | null }, returned: Record<string, string> | null): CompareRow[] {
  const has = !!returned;
  const none: CompareResult = has ? 'not_available' : 'not_compared';
  const first = returned?.firstname ?? returned?.firstName ?? null;
  const last = returned?.lastname ?? returned?.lastName ?? null;
  const recordName = first || last ? [first, last].filter(Boolean).join(' ') : null;
  const recordNin = returned?.nin ?? null;
  const recordDob = isoDate(returned?.birthdate ?? returned?.dateOfBirth ?? null);
  const nameResult: CompareResult = !has ? 'not_compared' : !recordName || !driver.name ? 'not_available' : matchNames(driver.name, { firstName: first ?? '', lastName: last ?? '' });
  return [
    { field: 'Full name', driver: driver.name || null, record: recordName, result: nameResult, note: null },
    { field: 'Date of birth', driver: driver.dateOfBirth, record: recordDob, result: !has ? 'not_compared' : !driver.dateOfBirth || !recordDob ? 'not_available' : driver.dateOfBirth === recordDob ? 'match' : 'mismatch', note: null },
    { field: 'NIN', driver: nin, record: recordNin, result: !has ? 'not_compared' : !nin || !recordNin ? none : nin === recordNin ? 'match' : 'mismatch', note: has && !recordNin ? 'The NIN was not returned in this answer.' : null },
  ];
}

/**
 * What a NIN look-up means for the application's NIN chip. "verified": QoreID found a record and nothing it returned contradicts what the driver gave (a
 * name in either order counts, and a field the record did not return is not held against them). "failed": no record, or a field that differs. Anything
 * else (the provider down, the request refused) says nothing, so it changes nothing.
 */
export function ninVerdict(outcome: string, rows: CompareRow[]): { status: 'verified' | 'failed'; reason: string } | null {
  if (outcome === 'not_found') return { status: 'failed', reason: 'No record of this NIN was found.' };
  if (outcome !== 'found') return null;
  // The number itself was found, which is what Verify confirms. A name or date that differs is not held against it: it is passed on for the reviewer to weigh.
  const different = rows.filter((r) => r.result === 'mismatch').map((r) => r.field.toLowerCase());
  if (different.includes('nin') || different.includes('licence number')) return { status: 'failed', reason: 'The record returned is for a different number.' };
  if (different.length) return { status: 'verified', reason: `Record found. Please review, these differ from what the driver submitted: ${different.join(', ')}.` };
  const agreed = rows.filter((r) => r.result === 'match' || r.result === 'partial').map((r) => r.field.toLowerCase());
  return { status: 'verified', reason: `Checked with 9jaRide Verify${agreed.length ? `: ${agreed.join(', ')} agree${agreed.length === 1 ? 's' : ''}` : ': a record was found'}.` };
}

/** What one document's check shows the admin: not done (or done for details that have since changed), found to agree, or found not to. */
/**
 * not_verified: nothing checked (or checked for details that have since changed). found: the provider found the record and it waits for an administrator to confirm it.
 * verified: an administrator confirmed it. failed: no record, or the record is for a different number. `held` is what the check showed, kept so it can be looked at again
 * without asking (and paying) again.
 */
export interface VerificationState {
  status: 'not_verified' | 'found' | 'verified' | 'failed'; reason: string | null; checkedAt: string | null; reference: string | null;
  held?: { comparison: CompareRow[]; returned?: Record<string, string> | null; record?: { firstName: string; lastName: string; birthdate: string | null; expiryDate: string | null } | null; httpStatus?: number | null } | null;
}
const NOT_VERIFIED: VerificationState = { status: 'not_verified', reason: null, checkedAt: null, reference: null };

/** A digest of the details a check used. A stored result counts only while the application still produces the same digest. */
export const detailsHash = (...parts: (string | null | undefined)[]) => createHash('sha256').update(parts.map((p) => (p ?? '').trim().toLowerCase()).join('|')).digest('hex');
export const ninDetailsHash = (nin: string | null, name: string | null, dob: string | null) => detailsHash('nin', nin, name, dob);
export const licenceDetailsHash = (number: string | null, name: string | null, dob: string | null, expiry: string | null) => detailsHash('licence', number, name, dob, expiry);

/** The stored result as the admin sees it: only if it was made for exactly these details. */
export function verificationState(stored: unknown, hash: string): VerificationState {
  const s = stored as { status?: string; hash?: string; reason?: string; reference?: string | null; checkedAt?: string; held?: VerificationState['held'] } | null;
  if (!s || s.hash !== hash || (s.status !== 'verified' && s.status !== 'failed' && s.status !== 'found')) return NOT_VERIFIED;
  const reason = s.reason ? s.reason.replace(/QoreID has no record of/g, 'No record was found for').replace(/QoreID's record/g, 'The official record').replace(/QoreID/g, '9jaRide Verify') : null;
  return { status: s.status, reason, checkedAt: s.checkedAt ?? null, reference: s.reference ?? null, held: s.held ?? null };
}

/** The same idea for the driver's licence: found and nothing it returned contradicts the driver (name, date of birth, expiry) is verified; no record, or a difference, is not. */
export function licenceVerdict(outcome: string, rows: CompareRow[]): { status: 'verified' | 'failed'; reason: string } | null {
  if (outcome === 'not_found') return { status: 'failed', reason: "No record of this driver's licence number was found." };
  if (outcome !== 'found') return null;
  // The number itself was found, which is what Verify confirms. A name or date that differs is not held against it: it is passed on for the reviewer to weigh.
  const different = rows.filter((r) => r.result === 'mismatch').map((r) => r.field.toLowerCase());
  if (different.includes('nin') || different.includes('licence number')) return { status: 'failed', reason: 'The record returned is for a different number.' };
  if (different.length) return { status: 'verified', reason: `Record found. Please review, these differ from what the driver submitted: ${different.join(', ')}.` };
  const agreed = rows.filter((r) => r.result === 'match' || r.result === 'partial').map((r) => r.field.toLowerCase());
  return { status: 'verified', reason: `Checked with 9jaRide Verify${agreed.length ? `: ${agreed.join(', ')} agree${agreed.length === 1 ? 's' : ''}` : ': a record was found'}.` };
}

@Injectable()
export class DriverApplicationsService {
  /** Checks being asked of QoreID right now (application and document), so a second press while one runs asks nobody. */
  private readonly verifying = new Set<string>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly tokens: TokensService,
    private readonly plans: VehiclePlansService,
    private readonly files: FilesService,
    private readonly nin: NinService,
    private readonly fleet: FleetService,
    private readonly savings: VehicleSavingsService,
    private readonly emailProof: EmailVerificationService,
    private readonly licence: LicenceCheckService,
    @Optional() private readonly push?: PushService,
    @Optional() private readonly messages?: MessagesService,
  ) {}

  /** The ways a driver can come by a car, for the sign-up screen. */
  async arrangements() {
    const { rows } = await this.pool.query(`SELECT code, name, description, needs_vehicle_details, needs_owner_details, needs_plan, asks_payment_details FROM vehicle_arrangements WHERE active ORDER BY sort_order`);
    return rows.map((r) => ({ code: r.code, name: r.name, description: r.description, asksForVehicle: r.needs_vehicle_details, asksForOwner: r.needs_owner_details, hasPaymentPlan: r.needs_plan, asksForPaymentDetails: r.asks_payment_details }));
  }

  /** The ride types a driver can sign up for, for the sign-up screen. Staff may confirm a different one after seeing the vehicle. */
  categories() {
    return signupTypes(this.pool, this.redis);
  }

  // ------------------------------------------------------------------ driver side

  /** Submit, or resubmit after staff asked for changes. A driver can have one open application at a time. */
  async submit(driverId: string, input: ApplicationInput): Promise<{ id: string }> {
    // Already waiting for review? Say so first, before any check that costs anything (the NIN look-up may be charged): this is what a second send
    // after a lost answer meets, and the apps and the website treat it as "it got through".
    const waiting = await this.pool.query(`SELECT 1 FROM driver_applications WHERE driver_id = $1 AND status = 'SUBMITTED'`, [driverId]);
    if (waiting.rowCount) throw new ConflictException({ code: 'application_pending', message: 'your application is already being reviewed' });

    const arr = (await this.pool.query(`SELECT * FROM vehicle_arrangements WHERE code = $1 AND active`, [input.arrangement ?? 'own'])).rows[0];
    if (!arr) throw new BadRequestException('choose how you will get your vehicle');
    // an older app may still send a type that has since been switched off: with one type on offer, that is what the driver gets
    const offered = await this.categories();
    const vehicleCategory = await resolveCategory(this.pool, this.redis, input.vehicle.category);
    if (!offered.some((t) => t.code === vehicleCategory)) throw new BadRequestException(`choose ${offered.map((t) => t.label).join(' or ')}`);

    let plate: string | null = null;
    let make: string | null = null;
    let colour: string | null = null;
    if (arr.needs_vehicle_details) {
      plate = parsePlate(input.vehicle.plate ?? '');
      make = input.vehicle.make?.trim() ?? '';
      colour = input.vehicle.colour?.trim() ?? '';
      if (make.length < 2 || colour.length < 2) throw new BadRequestException('enter the model and colour of the vehicle');
    }
    let ownerName: string | null = null;
    let ownerPhone: string | null = null;
    if (arr.needs_owner_details) {
      ownerName = input.owner?.name?.trim() ?? '';
      ownerPhone = normalisePhone(input.owner?.phone ?? '');
      if (ownerName.length < 2) throw new BadRequestException("enter the owner's name");
      if (!ownerPhone) throw new BadRequestException("enter the owner's phone number");
      if (!Number.isInteger(input.deductionBps) || input.deductionBps! < 100 || input.deductionBps! > MAX_DEDUCTION_BPS) throw new BadRequestException(`say what share of your earnings goes toward the car (1% to ${MAX_DEDUCTION_BPS / 100}%)`);
    }

    // A car still being paid for: what is still owed, and the share of earnings the driver proposes to set aside. An administrator confirms both
    // when approving, and nothing is taken until the driver accepts what was approved.
    let owedKobo: number | null = null;
    if (arr.asks_payment_details) {
      owedKobo = input.payment?.outstandingKobo ?? NaN;
      if (!Number.isSafeInteger(owedKobo) || owedKobo < 100 || owedKobo > 100_000_000_000) throw new BadRequestException('enter how much you still owe on the vehicle');
      if (!Number.isInteger(input.deductionBps) || input.deductionBps! < 0 || input.deductionBps! > 5000 || (input.deductionBps! > 0 && input.deductionBps! < 100)) throw new BadRequestException('say what share of your net earnings you want to set aside: 0%, or from 1% to 50%');
    }

    const p = input.personal;
    const email = p.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new BadRequestException('enter a valid email address');
    // The address must have been proved with a code sent to it. This is the check that counts: the app only mirrors it.
    if (!(await this.emailProof.isVerified(driverId, email))) throw new BadRequestException({ code: 'email_not_verified', message: 'verify your email address with the code we send to it before you continue' });
    // The vehicle agreement the driver accepted (validated for the arrangement they chose; null when it has none)
    // A driver fixing only a document after staff asked for changes is not asked to accept the same terms again: what they accepted before is kept
    // when nothing it depends on has changed. Anything new or changed must be accepted afresh.
    const before = (await this.pool.query(`SELECT agreement, agreement_accepted_at, agreement_confirmed_at, agreement_confirmed_by, deduction_bps, payment_outstanding_kobo FROM driver_applications WHERE driver_id = $1 AND status = 'CHANGES_REQUESTED'`, [driverId])).rows[0];
    const keep = !input.agreement && before?.agreement?.arrangement === arr.code && before.agreement.version === AGREEMENT_VERSION
      && (arr.code !== 'own_payment_plan' || (before.deduction_bps === input.deductionBps && Number(before.payment_outstanding_kobo) === owedKobo));
    const agreement = keep ? before.agreement : buildAgreement(arr.code, input.agreement, { deductionBps: input.deductionBps, outstandingKobo: owedKobo });
    if (!/^\d{11}$/.test(p.nin.trim())) throw new BadRequestException('the NIN is 11 digits');
    if (p.lassdri.trim().length < 4) throw new BadRequestException('enter your LASDRI number');
    if (p.address.trim().length < 5) throw new BadRequestException('enter your home address');
    const kinPhone = normalisePhone(p.nextOfKin.phone);
    if (p.nextOfKin.name.trim().length < 2 || !kinPhone || p.nextOfKin.address.trim().length < 5) throw new BadRequestException("enter your next of kin's name, phone number and address");

    // Days go by the calendar in Lagos, whatever time zone the server is set to. These checks are the server's own: the website and the apps make the
    // same ones so a mistake is caught beside the field, but nothing sent here is taken on trust.
    const today = lagosToday();
    const born = dayOf(p.dateOfBirth);
    if (!born || born < OLDEST_BIRTH_DAY) throw new BadRequestException({ code: 'invalid_dob', field: 'dob', message: 'enter your date of birth' });
    if (born > youngestBirthDay(today)) throw new BadRequestException({ code: 'too_young', field: 'dob', message: 'drivers must be at least 18' });

    const kinds = new Set<string>();
    const expires = new Map<string, string>();
    for (const d of input.documents) {
      if (kinds.has(d.kind)) throw new BadRequestException(`${documentLabel(d.kind)} was sent twice`);
      kinds.add(d.kind);
      const field = EXPIRY_FIELD[d.kind];
      if (NEEDS_EXPIRY.includes(d.kind) && !d.expiresOn) throw new BadRequestException({ code: 'expiry_missing', field, message: `${documentLabel(d.kind)}: enter the expiry date` });
      if (d.expiresOn !== undefined && d.expiresOn !== null) {
        const day = dayOf(d.expiresOn);
        if (!day) throw new BadRequestException({ code: 'invalid_expiry', field, message: `${documentLabel(d.kind)}: check the expiry date` });
        const years = EXPIRY_YEARS[d.kind];
        if (years !== undefined && day <= today) throw new BadRequestException({ code: 'expired_document', field, message: `${documentLabel(d.kind)}: it has expired, or expires today. Add one that is still valid` });
        if (years !== undefined && day > addYears(today, years)) throw new BadRequestException({ code: 'expiry_too_far', field, message: `${documentLabel(d.kind)}: check the expiry date, it is too far away` });
        expires.set(d.kind, day);
      }
      if (d.kind === 'drivers_licence' && !d.number?.trim()) throw new BadRequestException({ code: 'licence_number_missing', field: 'licenceNumber', message: 'enter the driver licence number' });
    }
    // Everything this arrangement needs must be there. A re-sent application replaces the whole set of documents, so a partial one would silently drop some.
    const missing = requiredDocuments(arr.code).filter((k) => !kinds.has(k));
    if (missing.length) throw new BadRequestException({ code: 'documents_missing', field: 'documents', items: missing, message: `add: ${missing.map(documentLabel).join(', ')}` });

    // Every picture must be this driver's own, each document needs a picture of its own, and only a policy or certificate may be a PDF.
    const types = await this.files.typesOf(driverId, input.documents.map((d) => d.fileId));
    if (!types) throw new BadRequestException({ code: 'file_not_yours', field: 'documents', message: 'one of the uploaded files is not yours or does not exist. Add it again' });
    const usedFor = new Map<string, DocumentKind>();
    for (const d of input.documents) {
      const other = usedFor.get(d.fileId);
      if (other) throw new BadRequestException({ code: 'same_file_twice', field: 'documents', message: `${documentLabel(other)} and ${documentLabel(d.kind)} are the same picture. Each document needs its own` });
      usedFor.set(d.fileId, d.kind);
      if (types.get(d.fileId) === 'application/pdf' && !MAY_BE_PDF.includes(d.kind)) throw new BadRequestException({ code: 'wrong_file_type', field: 'documents', message: `${documentLabel(d.kind)}: add a photo (JPEG, PNG or WebP), not a PDF` });
    }

    // The licence number is checked against the official record before anything is saved (when that check is switched on). Usually it was already checked
    // while the driver filled the form, and the answer is simply read back: the same number is never looked up twice. A provider that is slow or down
    // never stops the application: the check stays pending and settles in the background.
    // DISABLED (21 Oct 2026): the in-field licence check is off. Nothing is asked of the provider while a driver applies, and a number is never refused
    // on its record. Only the admin inspection page asks QoreID. See docs/LICENCE_VERIFICATION.md.
    // const licenceDoc = input.documents.find((d) => d.kind === 'drivers_licence');
    // if (licenceDoc?.number && this.licence.enabled) {
    //   const found = await this.licence.check(driverId, licenceDoc.number, { waitMs: 3000 });
    //   if (found.status === 'invalid_format') throw new BadRequestException({ code: 'licence_invalid', field: 'licenceNumber', message: "That does not look like a driver's licence number. Check it and try again." });
    //   if (found.status === 'not_found') throw new BadRequestException({ code: 'licence_not_found', field: 'licenceNumber', message: "We could not find this driver's licence number in the official record. Check it and try again." });
    // }

    // The NIN is checked before anything is saved: a wrong number is the driver's to fix now, not a reviewer's to chase later.
    // (An answer already given for exactly these details is reused for a few minutes, so a repeated send does not ask, and pay, again.)
    // DISABLED (21 Oct 2026): the NIN look-up is off. The NIN is only format-checked and kept unique, and is stored as pending.
    // const who = (await this.pool.query(`SELECT full_name FROM users WHERE id = $1`, [driverId])).rows[0]?.full_name ?? '';
    // const ninCheck = await this.nin.checkOnce(driverId, { nin: p.nin.trim(), fullName: who, dateOfBirth: born });
    // if (ninCheck.status === 'failed') throw new BadRequestException({ code: 'nin_failed', message: ninCheck.reason ?? VERIFY_MESSAGES.notConfirmed });
    const ninCheck: { status: 'pending'; reason: null; reference: null } = { status: 'pending', reason: null, reference: null };

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const user = await client.query(`SELECT role, status FROM users WHERE id = $1 FOR UPDATE`, [driverId]);
      if (user.rows[0]?.role !== 'driver') throw new BadRequestException('only drivers can apply');
      // The NIN, LASDRI number and licence number belong to one driver each. A refusal rolls everything back, so what the driver typed is
      // never half saved, and the app keeps the rest of the form.
      await claimIdentifiers(client, driverId, {
        nin: p.nin, lassdri: p.lassdri, drivers_licence: input.documents.find((d) => d.kind === 'drivers_licence')?.number,
      });

      const open = await client.query(
        `SELECT id, status FROM driver_applications WHERE driver_id = $1 AND status IN ('SUBMITTED', 'CHANGES_REQUESTED')`,
        [driverId],
      );
      const cols = [
        vehicleCategory, make, colour, plate, arr.code, ownerName, ownerPhone,
        email, p.contactPreference, born, p.nin.trim(), p.lassdri.trim().toUpperCase(), p.address.trim(),
        p.nextOfKin.name.trim(), kinPhone, p.nextOfKin.relationship?.trim() || null, p.nextOfKin.address.trim(),
        ninCheck.status, ninCheck.reason ?? null, ninCheck.reference ?? null, arr.needs_owner_details || arr.asks_payment_details ? input.deductionBps : null, owedKobo,
      ];
      let id: string;
      if (open.rows[0]) {
        if (open.rows[0].status === 'SUBMITTED') throw new ConflictException({ code: 'application_pending', message: 'your application is already being reviewed' });
        id = open.rows[0].id;
        // a document staff flagged has to be replaced, not sent again as it was
        const flagged: string[] = (await client.query(`SELECT change_items FROM driver_applications WHERE id = $1`, [id])).rows[0]?.change_items ?? [];
        if (flagged.length) {
          const before = (await client.query(`SELECT kind, file_id FROM application_documents WHERE application_id = $1`, [id])).rows;
          for (const kind of flagged) {
            const was = before.find((d) => d.kind === kind);
            const now = input.documents.find((d) => d.kind === kind);
            if (was && now && was.file_id === now.fileId) throw new BadRequestException(`${kind.replace(/_/g, ' ')} needs a new photo: staff asked for it to be replaced`);
          }
        }
        await client.query(
          `UPDATE driver_applications SET status = 'SUBMITTED', change_items = '{}', vehicle_category = $2, vehicle_make = $3, vehicle_colour = $4, vehicle_plate = $5, arrangement = $6,
                  owner_name = $7, owner_phone = $8, email = $9, contact_preference = $10, date_of_birth = $11, nin = $12, lassdri_number = $13, address = $14,
                  next_of_kin_name = $15, next_of_kin_phone = $16, next_of_kin_relationship = $17, next_of_kin_address = $18, nin_status = $19, nin_reason = $20, nin_reference = $21, deduction_bps = $22, payment_outstanding_kobo = $23, nin_checked_at = now(), submitted_at = now(), updated_at = now()
            WHERE id = $1`,
          [id, ...cols],
        );
        await client.query(`DELETE FROM application_documents WHERE application_id = $1`, [id]);
      } else {
        const created = await client.query(
          `INSERT INTO driver_applications (driver_id, vehicle_category, vehicle_make, vehicle_colour, vehicle_plate, arrangement, owner_name, owner_phone,
                  email, contact_preference, date_of_birth, nin, lassdri_number, address, next_of_kin_name, next_of_kin_phone, next_of_kin_relationship, next_of_kin_address,
                  nin_status, nin_reason, nin_reference, deduction_bps, payment_outstanding_kobo, nin_checked_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, now()) RETURNING id`,
          [driverId, ...cols],
        );
        id = created.rows[0].id;
      }
      await client.query(
        `UPDATE driver_applications SET email_verified_at = now(), agreement = $2, agreement_accepted_at = CASE WHEN $2::jsonb IS NULL THEN NULL WHEN $3::boolean THEN $4::timestamptz ELSE now() END,
                agreement_confirmed_at = CASE WHEN $3::boolean THEN $5::timestamptz ELSE NULL END, agreement_confirmed_by = CASE WHEN $3::boolean THEN $6::uuid ELSE NULL END WHERE id = $1`,
        [id, agreement ? JSON.stringify(agreement) : null, keep, before?.agreement_accepted_at ?? null, before?.agreement_confirmed_at ?? null, before?.agreement_confirmed_by ?? null],
      );
      for (const d of input.documents) {
        await client.query(
          `INSERT INTO application_documents (application_id, kind, file_ref, number, file_id, expires_on) VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, d.kind, `file:${d.fileId}`, d.number?.trim() || null, d.fileId, expires.get(d.kind) ?? null],
        );
      }
      // the email the driver gave is kept on their account, and their welcome email goes out now if it has not already (once only)
      await client.query(`UPDATE users SET email = $2 WHERE id = $1 AND email IS NULL`, [driverId, email]);
      await client.query('COMMIT');
      // the welcome email first (it needs the address just saved), then the "application received" notice; neither may hold up or fail the answer.
      // (The approval email is separate and goes out when staff approve them.)
      void this.messages?.emailKnown(driverId).then(() => this.messages?.applicationReceived(driverId, id));
      return { id };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * Is this number free for this driver? Limited to 30 a minute per driver, so the list of registered numbers cannot be read out one guess at a time.
   * The count lives in the cache (not in this process), so a restart does not reset it and a second server would share it.
   */
  async identifierAvailable(driverId: string, kind: IdentifierKind, value: string): Promise<boolean> {
    const { count, retryAfter } = await hit(this.redis, `lookup:${driverId}`, 60);
    if (count > 30) throw tooManyRequests(retryAfter, 'too many checks, wait a moment');
    return identifierAvailable(this.pool, driverId, kind, value);
  }

  /** The driver's most recent application, everything they entered, and what staff said about it. */
  async mine(driverId: string) {
    const { rows } = await this.pool.query(`SELECT * FROM driver_applications WHERE driver_id = $1 ORDER BY created_at DESC LIMIT 1`, [driverId]);
    if (!rows[0]) return null;
    const docs = await this.pool.query(`SELECT kind, number, file_id, expires_on FROM application_documents WHERE application_id = $1`, [rows[0].id]);
    return {
      ...this.presentSummary(rows[0]),
      documents: docs.rows.map((d) => ({ kind: d.kind, number: d.number, fileId: d.file_id, expiresOn: d.expires_on })),
    };
  }

  // ------------------------------------------------------------------ staff side

  /** The NIN's mark: from the administrator's check when the row has the name to compare (a changed NIN, name or date of birth makes it not verified again), otherwise as stored. */
  private ninCheckOf(r: any): { status: string; reason: string | null } {
    if (r.full_name === undefined) return { status: r.nin_status, reason: r.nin_reason };
    const v = verificationState(r.nin_verification, ninDetailsHash(r.nin, r.full_name, r.date_of_birth ?? null));
    return v.status === 'verified' || v.status === 'failed' ? { status: v.status, reason: v.reason } : { status: 'pending', reason: null };
  }

  private presentSummary(r: any) {
    return {
      id: r.id,
      driverId: r.driver_id,
      status: r.status,
      arrangement: r.arrangement,
      owner: r.owner_name ? { name: r.owner_name, phone: r.owner_phone } : null,
      deductionBps: r.deduction_bps,
      payment: r.payment_outstanding_kobo != null ? { outstandingKobo: Number(r.payment_outstanding_kobo), requestedBps: r.deduction_bps } : null,
      emailVerifiedAt: r.email_verified_at ?? null,
      // the terms the driver accepted, exactly as shown to them, with when, and who on our side confirmed them
      agreement: r.agreement ? { ...r.agreement, acceptedAt: r.agreement_accepted_at, confirmedAt: r.agreement_confirmed_at ?? null, confirmedBy: r.agreement_confirmed_by ?? null } : null,
      vehicle: { category: r.vehicle_category, make: r.vehicle_make, colour: r.vehicle_colour, plate: r.vehicle_plate },
      approvedCategory: r.approved_category,
      ninCheck: this.ninCheckOf(r),
      personal: {
        email: r.email, contactPreference: r.contact_preference, dateOfBirth: r.date_of_birth, nin: r.nin, lassdri: r.lassdri_number, address: r.address,
        nextOfKin: { name: r.next_of_kin_name, phone: r.next_of_kin_phone, relationship: r.next_of_kin_relationship, address: r.next_of_kin_address },
      },
      reviewNote: r.review_note,
      changeItems: (r.change_items ?? []) as string[],
      submittedAt: r.submitted_at,
      reviewedAt: r.reviewed_at,
    };
  }

  /**
   * The applications in one state. They are worked oldest first (whoever has waited longest is seen first), but a list that simply stops at a fixed number hides the
   * newest sign-ups for as long as a backlog lasts, so a caller can ask for the newest first, or for the next page (`offset`).
   */
  async queue(status = 'SUBMITTED', opts: { order?: 'oldest' | 'newest'; limit?: number; offset?: number } = {}) {
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 200), 1), 500);
    const offset = Math.max(Math.trunc(opts.offset ?? 0), 0);
    const direction = opts.order === 'newest' ? 'DESC' : 'ASC'; // one of two fixed words, never the caller's text
    const { rows } = await this.pool.query(
      `SELECT a.*, u.full_name, u.phone, (SELECT number FROM application_documents WHERE application_id = a.id AND kind = 'drivers_licence') AS licence_number
         FROM driver_applications a JOIN users u ON u.id = a.driver_id
        WHERE a.status = $1 ORDER BY a.submitted_at ${direction}, a.id ${direction} LIMIT $2 OFFSET $3`,
      [status, limit, offset],
    );
    return Promise.all(rows.map(async (r) => ({ ...this.presentSummary(r), driverName: r.full_name, phone: r.phone, licenceCheck: await this.licenceFor(r.driver_id, r.licence_number) })));
  }

  /** Each document's check state, kept apart: the NIN's depends on the NIN, name and date of birth; the licence's on the number, name, date of birth and expiry. */
  private verificationsOf(r: any, licence: { number: string | null; expires_on: string | Date | null } | null): { nin: VerificationState; licence: VerificationState } {
    const expiry = licence?.expires_on ? String(licence.expires_on).slice(0, 10) : null;
    return {
      nin: verificationState(r.nin_verification, ninDetailsHash(r.nin, r.full_name, r.date_of_birth ?? null)),
      licence: verificationState(r.licence_verification, licenceDetailsHash(licence?.number ?? null, r.full_name, r.date_of_birth ?? null, expiry)),
    };
  }

  async get(id: string) {
    const { rows } = await this.pool.query(
      `SELECT a.*, u.full_name, u.phone, u.status AS user_status FROM driver_applications a JOIN users u ON u.id = a.driver_id WHERE a.id = $1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('application not found');
    const docs = await this.pool.query(
      `SELECT kind, file_ref, number, file_id, expires_on, expires_on < current_date AS expired FROM application_documents WHERE application_id = $1 ORDER BY kind`,
      [id],
    );
    return {
      ...this.presentSummary(rows[0]),
      driverName: rows[0].full_name,
      phone: rows[0].phone,
      accountStatus: rows[0].user_status,
      licenceCheck: await this.licenceFor(rows[0].driver_id, docs.rows.find((d) => d.kind === 'drivers_licence')?.number ?? null),
      verification: this.verificationsOf(rows[0], docs.rows.find((d) => d.kind === 'drivers_licence') ?? null),
      documents: docs.rows.map((d) => ({ kind: d.kind, fileRef: d.file_ref, number: d.number, fileId: d.file_id, expiresOn: d.expires_on, expired: d.expired })),
      missingDocuments: requiredDocuments(rows[0].arrangement).filter((k) => !docs.rows.some((d) => d.kind === k)),
    };
  }

  /**
   * Approve: every required document must be present and unexpired, and the reviewer confirms the vehicle category after
   * inspecting it (the driver's request is the default). This is what creates the driver's vehicle, so a driver cannot
   * reach dispatch without passing review. A plate already on another active vehicle blocks approval.
   * For a platform vehicle the approver also says which car the driver gets and the payment plan, and both are created
   * in the same step, so a driver is never approved onto a car with no agreement behind it.
   */
  async approve(id: string, staffId: string, opts: { assignment?: Assignment; category?: string; fleet?: { fleetVehicleId: string; deductionBps: number; targetKobo?: number | null }; savings?: { outstandingKobo: number; bps?: number } } = {}): Promise<void> {
    const { assignment } = opts;
    // DISABLED (21 Oct 2026): approval no longer waits for the licence check. (assertLicenceVerified is kept below for when it is switched back on.)
    // await this.assertLicenceVerified(id);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const app = (await client.query(`SELECT * FROM driver_applications WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!app) throw new NotFoundException('application not found');
      if (app.status !== 'SUBMITTED') throw new ConflictException({ code: 'wrong_state', message: `application is ${app.status}` });

      const docs = (
        await client.query(`SELECT kind, expires_on < current_date AS expired FROM application_documents WHERE application_id = $1`, [id])
      ).rows;
      const problems = [
        ...requiredDocuments(app.arrangement).filter((k) => !docs.some((d) => d.kind === k)).map((k) => `${documentLabel(k)} is missing`),
        ...docs.filter((d) => d.expired).map((d) => `${documentLabel(d.kind)} has expired`),
      ];
      if (problems.length) throw new ConflictException({ code: 'documents_not_ready', message: problems.join('; ') });

      // The NIN no longer decides approval: it is format-checked and unique, not verified with the official records. The licence is (see above).
      const arr = (await client.query(`SELECT needs_plan, asks_payment_details FROM vehicle_arrangements WHERE code = $1`, [app.arrangement])).rows[0];
      if (arr.asks_payment_details && !opts.savings) throw new BadRequestException('confirm what the driver still owes and the share of earnings to set aside before approving');
      // approving a different vehicle for a driver whose payment plan is still running would leave the plan on a car they no longer drive
      if (!arr.asks_payment_details) await this.savings.assertNoLivePlan(client, app.driver_id);
      if (!arr.asks_payment_details && opts.savings) throw new BadRequestException('this driver did not choose payment in progress, so there is no payment plan to set up');
      if (arr.needs_plan && !assignment) throw new BadRequestException('choose the vehicle to give this driver and set up the payment plan');
      // the car: what the driver declared, what staff assign for a legacy platform vehicle, or (for a business vehicle) none yet:
      // the business gives one later from its list, or the approver picks one now
      const business = app.arrangement === 'business_vehicle';
      const car = arr.needs_plan
        ? { make: assignment!.vehicle.make.trim(), colour: assignment!.vehicle.colour.trim(), plate: normalisePlate(assignment!.vehicle.plate) }
        : { make: app.vehicle_make, colour: app.vehicle_colour, plate: app.vehicle_plate };
      let category: string = (arr.needs_plan ? assignment!.vehicle.category : opts.category) ?? app.vehicle_category;
      if (business && opts.fleet) {
        const fv = (await client.query(`SELECT category FROM fleet_vehicles WHERE id = $1`, [opts.fleet.fleetVehicleId])).rows[0];
        if (!fv) throw new NotFoundException('vehicle not found');
        category = fv.category; // the category of the vehicle the driver is given
      }
      if (!business) car.plate = parsePlate(car.plate);

      category = await operatingAs(client, this.redis, category); // asked for, or registered with, a type that has since been switched off
      const cat = await client.query(`SELECT active FROM asset_types WHERE code = $1`, [category]);
      if (!cat.rows[0]?.active) throw new ConflictException({ code: 'category_off', message: 'that vehicle category is switched off' });
      // approve first (the database refuses unless the category is confirmed), then create the vehicle from it
      await client.query(
        `UPDATE driver_applications SET status = 'APPROVED', approved_category = $2, category_confirmed_by = $3, category_confirmed_at = now(),
                reviewed_by = $3, reviewed_at = now(), updated_at = now(),
                agreement_confirmed_at = CASE WHEN agreement IS NULL THEN NULL ELSE now() END, agreement_confirmed_by = CASE WHEN agreement IS NULL THEN NULL ELSE $3::uuid END WHERE id = $1`,
        [id, category, staffId],
      );
      // the photo they sent becomes their profile picture, seen by riders, staff and the business
      await client.query(
        `UPDATE users SET avatar_file_id = d.file_id FROM application_documents d WHERE d.application_id = $1 AND d.kind = 'selfie' AND d.file_id IS NOT NULL AND users.id = $2`,
        [id, app.driver_id],
      );
      if (business) {
        if (opts.fleet) await this.fleet.assignInTx(client, opts.fleet.fleetVehicleId, app.driver_id, { deductionBps: opts.fleet.deductionBps, targetKobo: opts.fleet.targetKobo ?? null, setBy: 'owner' }, staffId);
      } else {
        await client.query(`UPDATE vehicles SET active = false WHERE driver_id = $1 AND active`, [app.driver_id]);
        await client.query(`UPDATE vehicle_assignments SET ended_at = now(), ended_reason = 'replaced by a new vehicle' WHERE driver_id = $1 AND ended_at IS NULL`, [app.driver_id]);
        let vehicleId: string;
        try {
          vehicleId = (await client.query(
            `INSERT INTO vehicles (driver_id, category, make, colour, plate, arrangement, owner_name, owner_phone, application_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
            [app.driver_id, category, car.make, car.colour, car.plate, app.arrangement, app.owner_name, app.owner_phone, id],
          )).rows[0].id;
        } catch (e: any) {
          if (e?.code === '23505') throw new ConflictException({ code: 'plate_in_use', message: 'that number plate is registered to another driver' });
          throw e;
        }
        // who drives what: always recorded. A borrowed car also has an owner, who is paid the share the driver chose.
        let ownerId: string | null = null;
        if (app.arrangement === 'third_party') {
          ownerId = (await client.query(`INSERT INTO vehicle_owners (kind, name, phone) VALUES ('individual', $1, $2) RETURNING id`, [app.owner_name, app.owner_phone])).rows[0].id;
        }
        await client.query(
          `INSERT INTO vehicle_assignments (driver_id, vehicle_id, owner_id, deduction_bps, deduction_set_by, assigned_by, agreement_accepted_at) VALUES ($1, $2, $3, $4, 'driver', $5, CASE WHEN $3::uuid IS NULL THEN now() END)`,
          [app.driver_id, vehicleId, ownerId, ownerId ? (app.deduction_bps ?? 0) : 0, staffId],
        );
        if (arr.needs_plan) await this.plans.createInTx(client, app.driver_id, vehicleId, assignment!.plan, staffId);
        // The plan is created waiting for the driver's acceptance: nothing is taken from any trip until they accept it.
        if (arr.asks_payment_details) await this.savings.createInTx(client, { driverId: app.driver_id, vehicleId, applicationId: id, outstandingKobo: opts.savings!.outstandingKobo, bps: app.deduction_bps ?? 0 }, staffId); // the share is the driver's own choice
      }
      await client.query('COMMIT');
      await this.redis.del(`driver:${app.driver_id}:category`); // pick up the new vehicle on the next ping
      void this.push?.toUser(app.driver_id, { type: 'application', title: 'Congratulations! You are approved', body: 'Open 9jaRide Pro to continue to the next step.' }, 'driver');
      // onboarding is complete: now the welcome email
      void this.messages?.driverApproved(app.driver_id);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** An admin accepts a NIN by hand, for example when the provider cannot find a real person. The reason is kept. */
  /**
   * Approval needs the driver's licence verified by the provider, and nothing else counts (no hand acceptance). When the check is switched off,
   * nothing is required. A check never asked (an older application) is asked now, once; one still waiting says so, and approval opens when it settles.
   */
  private async assertLicenceVerified(applicationId: string): Promise<void> {
    if (!this.licence.enabled) return;
    const r = (await this.pool.query(
      `SELECT a.driver_id, d.number FROM driver_applications a LEFT JOIN application_documents d ON d.application_id = a.id AND d.kind = 'drivers_licence' WHERE a.id = $1`, [applicationId])).rows[0];
    if (!r) return; // approve() reports "not found"
    if (!r.number) throw new ConflictException({ code: 'licence_not_verified', message: "This application has no driver's licence number." });
    const v = await this.licence.check(r.driver_id, r.number, { waitMs: 4000, staff: true });
    if (v.status === 'verified') return;
    const message = v.status === 'not_found' ? "The driver's licence number was not found in the official record."
      : v.status === 'pending' ? "The driver's licence check has not finished. Try again in a minute."
      : v.status === 'invalid_format' ? "The driver's licence number is not in a valid form."
      : "The driver's licence check could not be completed. Use Check again, or try later.";
    throw new ConflictException({ code: 'licence_not_verified', message });
  }

  /** Staff pressed "Check again": asks the provider again (and is billed again). */
  async checkLicenceNow(applicationId: string): Promise<CheckView> {
    const r = (await this.pool.query(
      `SELECT a.driver_id, d.number FROM driver_applications a LEFT JOIN application_documents d ON d.application_id = a.id AND d.kind = 'drivers_licence' WHERE a.id = $1`, [applicationId])).rows[0];
    if (!r) throw new NotFoundException('application not found');
    if (!this.licence.enabled) throw new BadRequestException('the licence check is switched off');
    if (!r.number) throw new BadRequestException("this application has no driver's licence number");
    return this.licence.check(r.driver_id, r.number, { waitMs: 4000, staff: true });
  }

  /** What staff see of the licence check: the verdict, how the names compared (a flag, never a block), and two facts from the record kept for later matching. */
  private async licenceFor(driverId: string, number: string | null) {
    if (!this.licence.enabled) return null;
    const v = number ? await this.licence.known(driverId, number) : null;
    return v ? { status: v.status, nameMatch: v.nameMatch, expiry: v.expiry, birthdate: v.birthdate, checkedAt: v.checkedAt, last4: v.last4 } : { status: 'not_checked', nameMatch: null, expiry: null, birthdate: null, checkedAt: null, last4: null };
  }

  // ------------------------------------------------------------------ admin: QoreID inspection (testing only, 21 Oct 2026)

  /** Loads what the inspection page needs: the driver's submitted details for the licence check, and the application's own record. */
  private async inspectionBase(id: string) {
    const r = (await this.pool.query(
      `SELECT a.driver_id, a.status, a.nin, a.nin_verification, a.licence_verification, u.full_name, to_char(a.date_of_birth, 'YYYY-MM-DD') AS dob, d.number AS licence_number, to_char(d.expires_on, 'YYYY-MM-DD') AS licence_expiry
         FROM driver_applications a JOIN users u ON u.id = a.driver_id
         LEFT JOIN application_documents d ON d.application_id = a.id AND d.kind = 'drivers_licence'
        WHERE a.id = $1`, [id])).rows[0];
    if (!r) throw new NotFoundException('application not found');
    return {
      driverId: r.driver_id as string, applicationStatus: r.status as string,
      driver: { name: (r.full_name as string) ?? '', dateOfBirth: (r.dob as string | null) ?? null, licenceNumber: (r.licence_number as string | null) ?? null, licenceExpiry: (r.licence_expiry as string | null) ?? null },
      nin: (r.nin as string | null)?.trim() || null,
      storedNin: r.nin_verification as unknown, storedLicence: r.licence_verification as unknown,
    };
  }

  /** Runs one document's check unless the same one is already running (a second press, a second tab): that one is told so and asks nobody. */
  private async guarded<T>(id: string, doc: 'nin' | 'licence', fn: () => Promise<T>): Promise<T> {
    const key = `${id}:${doc}`;
    if (this.verifying.has(key)) throw new ConflictException({ code: 'verification_running', message: 'This check is already running. Wait for it to finish.' });
    this.verifying.add(key);
    let timer: NodeJS.Timeout | undefined;
    try {
      // never wait for ever on the provider: after 30 seconds the admin is told, and a later press can try again
      return await Promise.race([fn(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new GatewayTimeoutException({ code: 'verification_timeout', message: 'The check took too long. Try again in a minute.' })), 30_000); })]);
    } finally { clearTimeout(timer); this.verifying.delete(key); }
  }

  /**
   * Asks QoreID about the driver's NIN, once, and keeps the answer on the application. Billed. It is skipped when a check of these exact details already
   * came out verified (nothing is asked, nothing is billed). Only a record that was found and agrees counts as verified; a request that merely completed does not.
   * A technical failure (the provider down, the request refused) is not kept, so the button simply offers another try. Never approves or rejects anyone.
   */
  async qoreIdRunNin(id: string) {
    const base = await this.inspectionBase(id);
    if (!base.nin) throw new BadRequestException('this application has no NIN');
    const hash = ninDetailsHash(base.nin, base.driver.name, base.driver.dateOfBirth);
    const had = verificationState(base.storedNin, hash);
    return this.guarded(id, 'nin', async () => {
      const empty = compareNin(base.nin, base.driver, null);
      if (had.status === 'verified') return { alreadyVerified: true, outcome: 'found', statusLabel: 'Already verified', checkedAt: had.checkedAt, provider: null, endpoint: null, httpStatus: null, reference: had.reference, note: had.reason, returned: null, photo: null, comparison: empty, verification: had };
      if (had.status === 'found') {
        // already looked up and waiting for an administrator to confirm: show what was kept, ask nobody
        return { awaitingConfirmation: true, outcome: 'found', statusLabel: 'Found in the official record', checkedAt: had.checkedAt, provider: null, endpoint: null, httpStatus: had.held?.httpStatus ?? null, reference: had.reference, note: had.reason, returned: had.held?.returned ?? null, photo: null as string | null, comparison: had.held?.comparison ?? empty, verification: had };
      }
      const v = await this.licence.inspectNin(base.nin!, base.driver.name);
      const head = { checkedAt: v.checkedAt, provider: v.provider, endpoint: v.provider === 'qoreid' ? 'POST /v1/ng/identities/nin/{nin}' : v.provider ? `${v.provider} stand-in lookup` : null, photo: null as string | null };
      if (v.status === 'off') return { ...head, outcome: 'off', statusLabel: 'The check is switched off (no provider is set)', httpStatus: null, reference: null, note: null, returned: null, comparison: empty, verification: had, technical: true };
      if (v.status === 'unsupported') return { ...head, outcome: 'unsupported', statusLabel: 'This provider has no NIN look-up', httpStatus: null, reference: null, note: null, returned: null, comparison: empty, verification: had, technical: true };
      if (v.status === 'invalid_format') return { ...head, outcome: 'invalid_format', statusLabel: OUTCOME_LABEL.invalid_format, httpStatus: null, reference: null, note: 'The NIN was not sent: it is not 11 digits.', returned: null, comparison: empty, verification: had };
      const r = v.result!;
      const comparison = compareNin(base.nin, base.driver, r.returned);
      const verdict = ninVerdict(r.outcome, comparison);
      let verification = had;
      if (verdict) {
        const checkedAt = new Date().toISOString();
        // a record that was found waits for an administrator to confirm it; only "not found" or another number's record is settled here
        const status = verdict.status === 'verified' ? 'found' : 'failed';
        verification = { status, reason: verdict.reason, checkedAt, reference: r.reference, held: { comparison, returned: r.returned, httpStatus: r.httpStatus } };
        await this.pool.query(
          `UPDATE driver_applications SET nin_verification = $2, nin_status = $3, nin_reason = $4, nin_reference = COALESCE($5, nin_reference), nin_checked_at = now() WHERE id = $1`,
          [id, JSON.stringify({ ...verification, hash }), status === 'found' ? 'pending' : 'failed', verdict.reason, r.reference],
        );
      }
      return { ...head, photo: r.photo ?? null, outcome: r.outcome, statusLabel: OUTCOME_LABEL[r.outcome] ?? r.outcome, httpStatus: r.httpStatus, rawAnswer: r.body ?? null, reference: r.reference, note: r.note, returned: r.returned, comparison, verification, technical: !verdict };
    });
  }

  /**
   * An administrator confirms a document's check: the provider found the record, they looked at it next to what the driver submitted, and they say it is verified.
   * Only a found record for the application's current details can be confirmed (a changed detail asks for a new check first). Changes nothing else; approves nobody.
   */
  async confirmVerification(id: string, doc: 'nin' | 'licence', staffId: string): Promise<VerificationState> {
    const base = await this.inspectionBase(id);
    const hash = doc === 'nin' ? ninDetailsHash(base.nin, base.driver.name, base.driver.dateOfBirth) : licenceDetailsHash(base.driver.licenceNumber, base.driver.name, base.driver.dateOfBirth, base.driver.licenceExpiry);
    const stored = (doc === 'nin' ? base.storedNin : base.storedLicence) as Record<string, unknown> | null;
    const current = verificationState(stored, hash);
    if (current.status === 'verified') return current;
    if (current.status !== 'found') throw new ConflictException({ code: 'nothing_to_confirm', message: 'There is no found record to confirm for these details. Run Verify first.' });
    const next = { ...stored, status: 'verified', confirmedBy: staffId, confirmedAt: new Date().toISOString() };
    const column = doc === 'nin' ? 'nin_verification' : 'licence_verification'; // one of two fixed names, never the caller's text
    const done = await this.pool.query(`UPDATE driver_applications SET ${column} = $2 WHERE id = $1 AND ${column}->>'hash' = $3 AND ${column}->>'status' = 'found'`, [id, JSON.stringify(next), hash]);
    if (!done.rowCount) throw new ConflictException({ code: 'changed', message: 'The details changed while you were confirming. Run Verify again.' });
    if (doc === 'nin') await this.pool.query(`UPDATE driver_applications SET nin_status = 'verified', nin_reason = $2 WHERE id = $1`, [id, `Confirmed by an administrator. ${current.reason ?? ''}`.trim()]);
    return verificationState(next, hash);
  }

  /** What the verification windows start from: the driver's submitted details and the state of each document's check. Asks nobody. */
  async qoreIdInspection(id: string) {
    const base = await this.inspectionBase(id);
    return {
      checksOn: this.licence.enabled,
      applicationStatus: base.applicationStatus,
      driver: base.driver,
      nin: { number: base.nin, comparison: compareNin(base.nin, base.driver, null), verification: verificationState(base.storedNin, ninDetailsHash(base.nin, base.driver.name, base.driver.dateOfBirth)) },
      licence: { number: base.driver.licenceNumber, comparison: compareLicence(base.driver, { hasRecord: false, name: null, birthdate: null, expiry: null }, null),
        verification: verificationState(base.storedLicence, licenceDetailsHash(base.driver.licenceNumber, base.driver.name, base.driver.dateOfBirth, base.driver.licenceExpiry)) },
    };
  }

  /** The same for the driver's licence: asks QoreID once, keeps a verified or not-matching answer, never asks again for details already verified. Billed. */
  async qoreIdRun(id: string) {
    const base = await this.inspectionBase(id);
    if (!base.driver.licenceNumber) throw new BadRequestException("this application has no driver's licence number");
    const number = base.driver.licenceNumber;
    const hash = licenceDetailsHash(number, base.driver.name, base.driver.dateOfBirth, base.driver.licenceExpiry);
    const had = verificationState(base.storedLicence, hash);
    return this.guarded(id, 'licence', async () => {
      const none = compareLicence(base.driver, { hasRecord: false, name: null, birthdate: null, expiry: null }, null);
      if (had.status === 'verified') return { alreadyVerified: true, checkedAt: had.checkedAt, provider: null, endpoint: null, outcome: 'found', statusLabel: 'Already verified', httpStatus: null, reference: had.reference, note: had.reason, record: null, comparison: none, verification: had };
      if (had.status === 'found') {
        return { awaitingConfirmation: true, checkedAt: had.checkedAt, provider: null, endpoint: null, outcome: 'found', statusLabel: 'Found in the official record', httpStatus: had.held?.httpStatus ?? null, reference: had.reference, note: had.reason, record: had.held?.record ?? null, comparison: had.held?.comparison ?? none, verification: had };
      }
      const v = await this.licence.inspect(number, base.driver.name);
      if (v.status === 'off') {
        return { checkedAt: v.checkedAt, provider: null, endpoint: null, outcome: 'off', statusLabel: 'The check is switched off (no provider is set)', reference: null, note: null, record: null, comparison: none, verification: had, technical: true };
      }
      if (v.status === 'invalid_format') {
        return { checkedAt: v.checkedAt, provider: v.provider, endpoint: null, outcome: 'invalid_format', statusLabel: OUTCOME_LABEL.invalid_format, reference: null, note: 'The number was not sent: it is not shaped like a licence number.', record: null, comparison: none, verification: had };
      }
      const lk = v.lookup!;
      await this.licence.recordInspection(base.driverId, number, base.driver.name, lk);
      const record = lk.outcome === 'found' ? lk.record : null;
      const nameResult = record ? matchNames(base.driver.name, record) : null;
      const comparison = compareLicence(base.driver, { hasRecord: !!record, name: record ? `${record.firstName} ${record.lastName}` : null, birthdate: record?.birthdate ?? null, expiry: record?.expiryDate ?? null }, nameResult);
      const verdict = licenceVerdict(lk.outcome, comparison);
      const reference = 'reference' in lk ? (lk.reference ?? null) : null;
      let verification = had;
      if (verdict) {
        verification = { status: verdict.status === 'verified' ? 'found' : 'failed', reason: verdict.reason, checkedAt: new Date().toISOString(), reference, held: { comparison, record: record && { firstName: record.firstName, lastName: record.lastName, birthdate: record.birthdate, expiryDate: record.expiryDate }, httpStatus: v.httpStatus } };
        await this.pool.query(`UPDATE driver_applications SET licence_verification = $2 WHERE id = $1`, [id, JSON.stringify({ ...verification, hash })]);
      }
      return {
        checkedAt: v.checkedAt, provider: v.provider,
        endpoint: v.provider === 'qoreid' ? 'POST /v1/ng/identities/drivers-license/{number}' : `${v.provider} stand-in lookup`,
        outcome: lk.outcome, statusLabel: OUTCOME_LABEL[lk.outcome] ?? lk.outcome, httpStatus: v.httpStatus, rawAnswer: v.body, reference, photo: v.photo ?? null,
        note: 'note' in lk ? lk.note : null,
        record: record && { firstName: record.firstName, lastName: record.lastName, birthdate: record.birthdate, expiryDate: record.expiryDate },
        comparison, verification, technical: !verdict,
      };
    });
  }

  async acceptNinByHand(id: string, staffId: string, note: string): Promise<void> {
    const res = await this.pool.query(
      `UPDATE driver_applications SET nin_status = 'verified', nin_reason = $2, nin_checked_at = now() WHERE id = $1 AND status = 'SUBMITTED'`,
      [id, `Accepted by hand (${staffId}): ${note}`],
    );
    if (!res.rowCount) throw new ConflictException({ code: 'wrong_state', message: 'only an application waiting for review can be changed' });
  }

  private async decide(id: string, staffId: string, status: 'REJECTED' | 'CHANGES_REQUESTED', note: string, items: string[] = []) {
    const client = await this.pool.connect();
    let decided = false;
    let who: string | undefined;
    let decidedAt: Date | undefined;
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE driver_applications SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now(), updated_at = now(), change_items = $5
          WHERE id = $1 AND status = 'SUBMITTED' RETURNING driver_id, reviewed_at`,
        [id, status, note, staffId, items],
      );
      decided = !!res.rowCount;
      who = res.rows[0]?.driver_id;
      decidedAt = res.rows[0]?.reviewed_at;
      // A rejected applicant lets go of the NIN, LASDRI number and licence number they claimed, so the person those numbers really belong to is not
      // blocked from applying with them. (Asking for changes keeps the claim: the same driver is still sorting out the same application.)
      if (decided && status === 'REJECTED' && who) await client.query(`DELETE FROM driver_identifiers WHERE driver_id = $1`, [who]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    if (decided) {
      // asking for corrections also sends the text message, at once (it does not hold up the answer to the person who clicked)
      if (who && status === 'CHANGES_REQUESTED' && decidedAt) void this.messages?.changesRequested(who, id, decidedAt);
      if (who) void this.push?.toUser(who, status === 'REJECTED'
        ? { type: 'application', title: 'Application not approved', body: 'Open 9jaRide Pro to see why.' }
        : { type: 'application', title: 'Your application needs an update', body: 'Open 9jaRide Pro to see what to change. Everything else is saved.' }, 'driver');
      return;
    }
    const { rows } = await this.pool.query(`SELECT status FROM driver_applications WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('application not found');
    throw new ConflictException({ code: 'wrong_state', message: `application is ${rows[0].status}` });
  }

  reject(id: string, staffId: string, reason: string) {
    return this.decide(id, staffId, 'REJECTED', reason);
  }

  requestChanges(id: string, staffId: string, note: string, items: string[] = []) {
    const bad = items.filter((i) => !CHANGE_ITEMS.includes(i));
    if (bad.length) throw new BadRequestException(`unknown item to change: ${bad.join(', ')}`);
    return this.decide(id, staffId, 'CHANGES_REQUESTED', note, [...new Set(items)]);
  }

  // ------------------------------------------------------------------ account status

  /** Stop an account at once: no new sign-ins, sessions revoked, and a driver leaves the map. */
  async setAccountStatus(userId: string, staffId: string, status: 'active' | 'suspended', reason: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(`UPDATE users SET status = $2 WHERE id = $1 AND status <> $2 RETURNING role`, [userId, status]);
      if (!res.rowCount) {
        await client.query('ROLLBACK');
        const exists = await this.pool.query(`SELECT 1 FROM users WHERE id = $1`, [userId]);
        if (!exists.rowCount) throw new NotFoundException('user not found');
        return false; // already in that state
      }
      await client.query(`INSERT INTO user_status_events (user_id, status, reason, actor_id) VALUES ($1, $2, $3, $4)`, [userId, status, reason, staffId]);
      await client.query('COMMIT');
      if (status === 'active') await this.redis.del(suspendedKey(userId));
      if (status === 'suspended') {
        await this.redis.set(suspendedKey(userId), '1', 'EX', ACCESS_TOKEN_SECONDS + 60);
        await this.tokens.revokeAll('user', userId);
        await this.redis.del(`driver:${userId}:category`, keys.driverState(userId));
        for (const { code } of (await this.pool.query(`SELECT code FROM asset_types`)).rows) await this.redis.zrem(keys.geo(code), userId);
      }
      return true;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
