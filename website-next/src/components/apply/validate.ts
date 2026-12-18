import type { Arrangement } from "@/lib/driverApi";
import { VERIFY_MESSAGES } from "@/lib/messages";
import { emailOk, isAdult, isFuture, isTooFarAway, neededDocuments, owedOk, phoneOk, plateOk, PLATE_MESSAGE, payShareOk, shareOk, toIsoDate } from "@/lib/applyRules";
import { agreementProblems } from "./agreementRules";
import type { Draft } from "./draft";

/** What is wrong on each step, keyed by field. Empty means the step can go on. The messages are the driver app's. */
export type Problems = Record<string, string>;

export function arrangementProblems(d: Draft): Problems {
  return d.arrangement ? {} : { arrangement: "Choose how you will drive with us." };
}

export function aboutProblems(d: Draft): Problems {
  const p: Problems = {};
  const dob = toIsoDate(d.dob);
  if (!dob || !isAdult(dob)) p.dob = "Choose your date of birth. You must be at least 18.";
  if (d.address.trim().length < 5) p.address = "Enter your home address.";
  if (!/^\d{11}$/.test(d.nin)) p.nin = VERIFY_MESSAGES.invalidFormat;
  if (d.lassdri.trim().length < 4) p.lassdri = "Enter your LASDRI number.";
  if (!emailOk(d.email)) p.email = "Enter a valid email address.";
  else if (d.emailVerified.trim().toLowerCase() !== d.email.trim().toLowerCase()) p.email = "Verify your email address with the code we send to it.";
  if (!d.uploads.selfie) p.selfie = "Add your photo. Riders and our team need to recognise you.";
  return p;
}

export function kinProblems(d: Draft): Problems {
  const p: Problems = {};
  if (d.kinName.trim().length < 2) p.kinName = "Enter your next of kin's full name.";
  if (!phoneOk(d.kinPhone)) p.kinPhone = "Enter your next of kin's 11-digit phone number.";
  if (d.kinAddress.trim().length < 5) p.kinAddress = "Enter your next of kin's address.";
  return p;
}

export function vehicleProblems(d: Draft, a: Arrangement | null): Problems {
  const p: Problems = {};
  if (a?.asksForVehicle) {
    if (!plateOk(d.plate)) p.plate = PLATE_MESSAGE;
    if (d.make.trim().length < 2) p.make = "Enter the model of the vehicle.";
    if (d.colour.trim().length < 2) p.colour = "Enter the colour of the vehicle.";
  }
  if (a?.asksForOwner) {
    if (d.ownerName.trim().length < 2) p.ownerName = "Enter the name of the person who owns the car.";
    if (!phoneOk(d.ownerPhone)) p.ownerPhone = "Enter the owner's 11-digit phone number.";
    if (!shareOk(d.share)) p.share = "Choose what share of your earnings goes toward the car, between 1% and 90%.";
  }
  if (a?.asksForPaymentDetails) {
    if (!owedOk(d.owed)) p.owed = "Enter how much you still owe on the vehicle.";
    if (!payShareOk(d.share)) p.share = "Choose what share of your net earnings to set aside, from 0% to 50%.";
  }
  // the vehicle agreement: read, and accepted by the driver
  Object.assign(p, agreementProblems(d));
  return p;
}

export function documentProblems(d: Draft, a: Arrangement | null): Problems {
  const p: Problems = {};
  const need = neededDocuments(a?.code ?? d.arrangement);
  if (need.includes("drivers_licence")) {
    if (d.licenceNumber.trim().length < 4) p.licenceNumber = "Enter your driver's licence number.";
    const exp = toIsoDate(d.licenceExpiry);
    if (!exp || !isFuture(exp)) p.licenceExpiry = "Choose when your licence expires. It must be in the future.";
    else if (isTooFarAway(exp, "drivers_licence")) p.licenceExpiry = "That expiry date is too far away. Check the date on your licence.";
    if (!d.uploads.drivers_licence) p.drivers_licence = "Add a photo of your driver's licence.";
  }
  if (need.includes("lassdri") && !d.uploads.lassdri) p.lassdri_file = "Add a photo of the front of your LASDRI card.";
  if (need.includes("vehicle_photo") && !d.uploads.vehicle_photo) p.vehicle_photo = "Add a photo of the car showing the plate number.";
  if (need.includes("insurance")) {
    if (d.insuranceNumber.trim().length < 3) p.insuranceNumber = "Enter the insurance policy number.";
    const exp = toIsoDate(d.insuranceExpiry);
    if (!exp || !isFuture(exp)) p.insuranceExpiry = "Choose when the insurance expires. It must be in the future.";
    else if (isTooFarAway(exp, "insurance")) p.insuranceExpiry = "That expiry date is too far away. Check the date on your policy.";
    if (!d.uploads.insurance) p.insurance = "Add your insurance policy.";
  }
  return p;
}

/** The step (0 to 4) a server complaint about a field belongs to, so the person is taken back to it. */
export const stepOfField = (field: string): number =>
  ({ nin: 1, lassdri: 1, email: 1, dob: 1, address: 1, plate: 3, make: 3, colour: 3, owner: 3, ownerName: 3, ownerPhone: 3, share: 3, owed: 3, agreed: 3, licenceNumber: 4, licenceExpiry: 4, insuranceNumber: 4, insuranceExpiry: 4, drivers_licence: 4, documents: 4 } as Record<string, number>)[field] ?? 4;

