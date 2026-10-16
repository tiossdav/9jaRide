"use client";

import type { Arrangement } from "@/lib/driverApi";
import { adultLimitIso, CATEGORIES, cleanPlate, onlyDigits, showPlate, spacedPhone } from "@/lib/applyRules";
import { AgreementBlock } from "./Agreement";
import { CameraButton } from "./Camera";
import { EmailVerify } from "./EmailVerify";
import { availabilityStatus, ChoiceCard, ErrorText, Field, Notice, Pills } from "./ui";
import type { Draft } from "./draft";
import { useAvailability } from "./draft";
import type { Problems } from "./validate";

export interface StepProps { d: Draft; set: (p: Partial<Draft>) => void; problems: Problems; arr: Arrangement | null }

export function ArrangementStep({ d, set, problems, options }: Omit<StepProps, "arr"> & { options: Arrangement[] | null }) {
  if (options === null) return <Notice tone="info">Loading the options...</Notice>;
  if (options.length === 0) return <Notice>We could not load the options. Check your connection and refresh the page.</Notice>;
  return (
    <div role="radiogroup" aria-label="How will you drive with us?" className="flex flex-col gap-2.5">
      {options.map((o) => <ChoiceCard key={o.code} title={o.name} text={o.description} selected={d.arrangement === o.code} onSelect={() => set({ arrangement: o.code, agreedSig: "" })} />)}
      <ErrorText>{problems.arrangement}</ErrorText>
    </div>
  );
}

export function AboutStep({ d, set, problems, photo }: Omit<StepProps, "arr"> & { photo: { preview: string | null; busy: boolean; pick: (f: File) => void } }) {
  const nin = useAvailability("nin", d.nin, /^\d{11}$/.test(d.nin));
  const las = useAvailability("lassdri", d.lassdri.trim().toUpperCase(), d.lassdri.trim().length >= 4);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date of birth" type="date" value={d.dob} onChange={(v) => set({ dob: v })} autoComplete="bday" error={problems.dob} hint="You must be 18 or older." max={adultLimitIso()} min="1930-01-01" />
        <Field label="Email address" type="email" inputMode="email" value={d.email} onChange={(v) => set({ email: v.trim() })} placeholder="you@example.com" autoComplete="email" error={problems.email} hint="We email you about your application, and use it for sign-in codes." />
      </div>
      <EmailVerify email={d.email} verified={d.emailVerified} onVerified={(email) => set({ emailVerified: email })} />
      <Field label="Home address" value={d.address} onChange={(v) => set({ address: v })} placeholder="House number, street, area, city" autoComplete="street-address" error={problems.address} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="NIN (National Identification Number)" inputMode="numeric" value={d.nin} onChange={(v) => set({ nin: onlyDigits(v, 11) })} placeholder="11 digits"
          error={problems.nin ?? (nin === "taken" ? "This NIN is already registered." : null)} status={availabilityStatus(nin)} okText="Available."
          hint="We check this number for you. There is no card photo to upload." />
        <Field label="LASDRI number" value={d.lassdri} onChange={(v) => set({ lassdri: v.toUpperCase() })} placeholder="Your LASDRI card number"
          error={problems.lassdri ?? (las === "taken" ? "This LASDRI number is already registered." : null)} status={availabilityStatus(las)} okText="Available. Not used by another driver." />
      </div>
      <div className="flex flex-col gap-2.5">
        <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">YOUR PHOTO</span>
        <div className={`flex flex-col items-center gap-4 rounded-[14px] border bg-deep p-4 sm:flex-row sm:p-5 ${problems.selfie ? "border-[#ff6b6b]" : "border-line"}`}>
          <span className={`flex h-[84px] w-[84px] shrink-0 items-center justify-center overflow-hidden rounded-full border-2 ${photo.preview || d.uploads.selfie ? "border-neon" : "border-dashed border-[#3a5644]"}`}>
            {photo.preview
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={photo.preview} alt="Your photo" className="h-full w-full object-cover" />
              : <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#7f9887" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.2-4 4.2-6 8-6s6.8 2 8 6" /></svg>}
          </span>
          <div className="flex flex-col gap-2.5 text-center sm:text-left">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14.5px] font-bold">{d.uploads.selfie ? "Photo added" : "Add a clear photo of your face"}</span>
              <span className="text-[13px] leading-[1.5] text-muted">Take a new photo with your camera: face the camera in good light, with no sunglasses or hat. Riders and our team will see it. You cannot choose a photo from your gallery.</span>
            </div>
            <div className="flex flex-wrap justify-center gap-2.5 sm:justify-start">
              <CameraButton label={d.uploads.selfie ? "Retake photo" : "Take photo"} facing="user" name="selfie.jpg" busy={photo.busy} onPhoto={photo.pick}
                title="Take your photo" hint="Face the camera in good light, with no sunglasses or hat. The photo is taken with your camera; you cannot choose one from your files." />
            </div>
          </div>
        </div>
        <ErrorText>{problems.selfie}</ErrorText>
      </div>
      <div className="flex items-center gap-3 rounded-[10px] border border-line bg-deep px-3.5 py-3 text-[13px] leading-[1.5] text-muted">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7cff80" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 7l8.5 6 8.5-6" /></svg>
        We will email you about your application, at the address above.
      </div>
    </>
  );
}

export function KinStep({ d, set, problems }: Omit<StepProps, "arr">) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" value={d.kinName} onChange={(v) => set({ kinName: v })} placeholder="Next of kin's full name" error={problems.kinName} />
        <Field label="Phone number" type="tel" inputMode="tel" value={spacedPhone(d.kinPhone)} onChange={(v) => set({ kinPhone: onlyDigits(v, 11) })} placeholder="0803 000 0010" error={problems.kinPhone} />
      </div>
      <Field label="Relationship" optional value={d.kinRelationship} onChange={(v) => set({ kinRelationship: v })} placeholder="Spouse, parent, sibling..." />
      <Field label="Address" value={d.kinAddress} onChange={(v) => set({ kinAddress: v })} placeholder="Next of kin's address" error={problems.kinAddress} />
    </>
  );
}

export function VehicleStep({ d, set, problems, arr }: StepProps) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">CATEGORY</span>
        <Pills value={d.category} options={CATEGORIES} onChange={(v) => set({ category: v })} label="Category" />
        <span className="text-[12px] leading-[1.5] text-quiet">Our team will inspect the vehicle and confirm the category before you are approved.</span>
      </div>
      {arr?.code === "business_vehicle" ? (
        <div className="rounded-[14px] border border-line bg-deep p-4">
          <div className="text-[15px] font-bold">Business Vehicle</div>
          <p className="mt-1 text-[13px] leading-[1.55] text-muted">Once you are approved, the business or fleet partner assigns a vehicle to you. It sets the vehicle repayment, which is recorded separately from the 9jaRide Pro service charge, and you will see it before you start. You only need to be verified yourself; the business looks after the vehicle.</p>
        </div>
      ) : null}
      {arr?.asksForVehicle ? (
        <>
          <Field label="Plate number" value={showPlate(d.plate)} onChange={(v) => set({ plate: cleanPlate(v) })} placeholder="ABC-123XY" autoComplete="off" error={problems.plate} hint="Three letters, three digits, two letters" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Model" value={d.make} onChange={(v) => set({ make: v })} placeholder="Toyota Corolla" error={problems.make} />
            <Field label="Colour" value={d.colour} onChange={(v) => set({ colour: v })} placeholder="Silver" error={problems.colour} />
          </div>
          <p className="text-[12.5px] font-semibold text-muted">{arr.asksForOwner ? "Who you are paying for the vehicle: details below." : arr.asksForPaymentDetails ? "The vehicle is yours. Tell us what you still owe below." : "The vehicle is yours."}</p>
        </>
      ) : null}
      {arr?.asksForPaymentDetails ? (
        <div className="flex flex-col gap-4 rounded-[14px] border border-line p-4">
          <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">WHAT YOU STILL OWE</span>
          <Field label="Amount you still owe on the vehicle (₦)" inputMode="decimal" value={d.owed} onChange={(v) => set({ owed: v.replace(/[^\d.,]/g, "").slice(0, 15) })} placeholder="e.g. 2,000,000" error={problems.owed}
            hint="Our team checks this against your documents before approving." />
          <Field label="Share of your earnings to set aside (%)" inputMode="decimal" value={d.share} onChange={(v) => set({ share: v.replace(/[^\d.]/g, "").slice(0, 5) })} placeholder="e.g. 20" error={problems.share}
            hint="This share of what you earn on each trip is saved toward the balance, apart from your wallet. Our team confirms the final share, and nothing is taken until you accept it in the driver app." />
        </div>
      ) : null}
      {arr?.asksForOwner ? (
        <div className="flex flex-col gap-4 rounded-[14px] border border-line p-4">
          <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">WHO OWNS THE CAR</span>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Owner name" value={d.ownerName} onChange={(v) => set({ ownerName: v })} placeholder="Full name of the owner" error={problems.ownerName} />
            <Field label="Owner phone number" type="tel" inputMode="tel" value={spacedPhone(d.ownerPhone)} onChange={(v) => set({ ownerPhone: onlyDigits(v, 11) })} placeholder="0803 000 0010" error={problems.ownerPhone} />
          </div>
          <Field label="Share of your earnings toward the car (%)" inputMode="decimal" value={d.share} onChange={(v) => set({ share: v.replace(/[^\d.]/g, "").slice(0, 5) })} placeholder="e.g. 20" error={problems.share}
            hint="This share comes off each trip you earn and goes to the owner, like a regular repayment. You can change it later." />
        </div>
      ) : null}
      <AgreementBlock d={d} set={set} problems={problems} />
    </>
  );
}
