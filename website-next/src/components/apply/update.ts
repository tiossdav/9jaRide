import type { ExistingApplication } from "@/lib/driverApi";
import { EMPTY_DRAFT } from "./draft";
import type { Draft } from "./draft";

/**
 * Fixing an application after staff asked for changes. The driver signs in, sees only the parts staff named, changes them and sends. Everything else is
 * filled in from what they sent before, so they never retype it, and the server keeps what they accepted before (see DriverApplicationsService.submit).
 */

/** Which step (by position, as in ApplyFlow) each thing staff can flag belongs to. Anything else staff name is a document, which lives on the last step. */
const STEP_OF: Record<string, number> = { about_you: 1, selfie: 1, nin: 1, next_of_kin: 2, vehicle: 3 };

/** The steps to show, in order. When staff named nothing specific, every step after "how you'll drive" is shown. A business vehicle has no vehicle step. */
export function stepsToFix(items: string[], arrangement: string): number[] {
  const all = arrangement === "business_vehicle" ? [1, 2, 4] : [1, 2, 3, 4];
  if (!items.length) return all;
  const wanted = new Set(items.map((i) => STEP_OF[i] ?? 4));
  const steps = all.filter((s) => wanted.has(s));
  return steps.length ? steps : all;
}

/** The documents shown on the documents step: only those staff named. Undefined means all of them (nothing specific was named, or no document was). */
export function documentsToFix(items: string[]): string[] | undefined {
  const docs = items.filter((i) => !(i in STEP_OF));
  return docs.length ? docs : undefined;
}

/** "+2348031234567" as the form takes it: 08031234567. Anything already in that shape is left alone. */
export function localPhone(v: string): string {
  const digits = v.replace(/\D/g, "");
  return digits.startsWith("234") && digits.length === 13 ? `0${digits.slice(3)}` : v;
}

const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : "");

/**
 * The form as it stood when it was sent. A document staff flagged is left OUT of the uploads: it has to be replaced with a new picture (the server refuses
 * the same one again), and leaving it out is what makes the form ask for it.
 */
export function draftFromApplication(app: ExistingApplication, flagged: string[]): Draft {
  const p = app.personal;
  const doc = (kind: string) => app.documents.find((d) => d.kind === kind);
  const uploads: Draft["uploads"] = {};
  for (const d of app.documents) if (d.fileId && !flagged.includes(d.kind)) uploads[d.kind] = { id: d.fileId, name: "Sent before" };
  return {
    ...EMPTY_DRAFT,
    arrangement: app.arrangement,
    dob: day(p.dateOfBirth), address: p.address, nin: p.nin, lassdri: p.lassdri, email: p.email,
    // the server proved this address with a code when the application was sent; changing it makes the form ask for a new code
    emailVerified: p.email,
    kinName: p.kin.name, kinPhone: localPhone(p.kin.phone), kinRelationship: p.kin.relationship, kinAddress: p.kin.address,
    category: app.vehicle.category || "regular", plate: app.vehicle.plate, make: app.vehicle.make, colour: app.vehicle.colour,
    ownerName: app.owner?.name ?? "", ownerPhone: app.owner ? localPhone(app.owner.phone) : "",
    share: app.deductionBps != null ? String(app.deductionBps / 100) : EMPTY_DRAFT.share,
    owed: app.owedKobo != null ? String(app.owedKobo / 100) : "",
    licenceNumber: doc("drivers_licence")?.number ?? "", licenceExpiry: day(doc("drivers_licence")?.expiresOn),
    insuranceNumber: doc("insurance")?.number ?? "", insuranceExpiry: day(doc("insurance")?.expiresOn),
    uploads,
  };
}
