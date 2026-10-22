import { describe, expect, it } from "vitest";
import type { ExistingApplication } from "@/lib/driverApi";
import { documentsToFix, draftFromApplication, localPhone, stepsToFix } from "./update";

const app: ExistingApplication = {
  status: "CHANGES_REQUESTED", reviewNote: "NIN is not correct", changeItems: ["about_you"], arrangement: "own",
  vehicle: { category: "comfort", make: "Toyota", colour: "Black", plate: "ABC123XY" },
  owner: null, deductionBps: null, owedKobo: null,
  personal: { email: "a@b.co", dateOfBirth: "2000-03-31T00:00:00.000Z", nin: "91484350009", lassdri: "LAS-1", address: "1 Marina Road",
    kin: { name: "Ngozi Eze", phone: "+2348031230000", relationship: "Sister", address: "4 Allen Avenue" } },
  documents: [
    { kind: "selfie", number: null, fileId: "f-selfie", expiresOn: null },
    { kind: "drivers_licence", number: "BDJ73535AA48", fileId: "f-lic", expiresOn: "2028-10-26T00:00:00.000Z" },
    { kind: "lassdri", number: null, fileId: "f-las", expiresOn: null },
    { kind: "insurance", number: "POL-1", fileId: "f-ins", expiresOn: "2026-11-29" },
  ],
};

describe("fixing an application after staff asked for changes", () => {
  it("shows only the steps staff named, in order", () => {
    expect(stepsToFix(["about_you"], "own")).toEqual([1]);
    expect(stepsToFix(["vehicle", "next_of_kin"], "own")).toEqual([2, 3]);
    expect(stepsToFix(["selfie"], "own")).toEqual([1]); // the driver photo is on the About you step
    expect(stepsToFix(["drivers_licence", "about_you"], "own")).toEqual([1, 4]); // a document is on the documents step
  });

  it("shows every step after 'how you'll drive' when nothing specific was named, and has no vehicle step for a business vehicle", () => {
    expect(stepsToFix([], "own")).toEqual([1, 2, 3, 4]);
    expect(stepsToFix([], "business_vehicle")).toEqual([1, 2, 4]);
    expect(stepsToFix(["vehicle"], "business_vehicle")).toEqual([1, 2, 4]); // nothing to show for it: fall back to all rather than an empty form
  });

  it("shows only the documents staff named", () => {
    expect(documentsToFix(["about_you", "insurance"])).toEqual(["insurance"]);
    expect(documentsToFix(["about_you"])).toBeUndefined();
  });

  it("fills the form from what was sent, so nothing is retyped", () => {
    const d = draftFromApplication(app, ["about_you"]);
    expect(d).toMatchObject({ arrangement: "own", dob: "2000-03-31", nin: "91484350009", email: "a@b.co", emailVerified: "a@b.co", kinPhone: "08031230000", plate: "ABC123XY", licenceNumber: "BDJ73535AA48", licenceExpiry: "2028-10-26", insuranceExpiry: "2026-11-29" });
    expect(Object.keys(d.uploads).sort()).toEqual(["drivers_licence", "insurance", "lassdri", "selfie"]);
    expect(d.uploads.drivers_licence.id).toBe("f-lic");
  });

  it("leaves a flagged document out, so the form asks for a new picture", () => {
    const d = draftFromApplication(app, ["drivers_licence", "selfie"]);
    expect(d.uploads.drivers_licence).toBeUndefined();
    expect(d.uploads.selfie).toBeUndefined();
    expect(d.uploads.lassdri.id).toBe("f-las");
  });

  it("writes a phone number the way the form takes it", () => {
    expect(localPhone("+2348031230000")).toBe("08031230000");
    expect(localPhone("08031230000")).toBe("08031230000");
  });
});
