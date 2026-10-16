import type { Arrangement } from "@/lib/driverApi";
import { cleanPlate, neededDocuments, owedKobo, shareBps, toIsoDate } from "@/lib/applyRules";
import { agreementPayload } from "./agreementRules";
import type { Draft } from "./draft";

/** The application exactly as the server takes it (the same shape the driver app sends), made from what was typed. */
export function buildApplication(d: Draft, arr: Arrangement | null) {
  const kinds = ["selfie", ...neededDocuments(d.arrangement)] as const;
  const relationship = d.kinRelationship.trim();
  return {
    arrangement: d.arrangement,
    vehicle: { category: d.category, ...(arr?.asksForVehicle ? { make: d.make.trim(), colour: d.colour.trim(), plate: cleanPlate(d.plate) } : {}) },
    ...(arr?.asksForOwner ? { owner: { name: d.ownerName.trim(), phone: d.ownerPhone }, deductionBps: shareBps(d.share) } : {}),
    ...(arr?.asksForPaymentDetails ? { payment: { outstandingKobo: owedKobo(d.owed) }, deductionBps: shareBps(d.share) } : {}),
    agreement: agreementPayload(d),
    personal: {
      email: d.email.trim().toLowerCase(), contactPreference: "email" as const, dateOfBirth: toIsoDate(d.dob) ?? "", nin: d.nin, lassdri: d.lassdri.trim().toUpperCase(), address: d.address.trim(),
      nextOfKin: { name: d.kinName.trim(), phone: d.kinPhone, ...(relationship ? { relationship } : {}), address: d.kinAddress.trim() },
    },
    documents: kinds.map((kind) => ({
      kind, fileId: d.uploads[kind].id,
      ...(kind === "drivers_licence" ? { number: d.licenceNumber.trim().toUpperCase(), expiresOn: toIsoDate(d.licenceExpiry) ?? "" } : {}),
      ...(kind === "insurance" ? { number: d.insuranceNumber.trim(), expiresOn: toIsoDate(d.insuranceExpiry) ?? "" } : {}),
    })),
  };
}
