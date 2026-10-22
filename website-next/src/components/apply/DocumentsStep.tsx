"use client";

import { latestExpiryIso, neededDocuments, tomorrowIso } from "@/lib/applyRules";
import { VERIFY_MESSAGES } from "@/lib/messages";
import type { DocKind } from "@/lib/applyRules";
import { CameraButton } from "./Camera";
import { availabilityStatus, DocCard, ErrorText, Field, FileRow, Notice, UploadButton } from "./ui";
import { useAvailability } from "./draft";
import { useLicenceCheck } from "./useLicenceCheck";
import type { StepProps } from "./Steps";
import type { UploadProblem } from "./usePictures";

// What the file box offers. It is only a suggestion: the real check is made on the file itself (lib/uploadRules.ts) and again by the server.
const IMAGES = "image/*";
const IMAGES_OR_PDF = "image/*,application/pdf";

/** The photo of the car: from the camera only, so it shows the car as it is right now. */
function VehicleCamera({ label, ghost, busy, onPhoto }: { label: string; ghost?: boolean; busy: boolean; onPhoto: (f: File) => void }) {
  return (
    <CameraButton label={label} kind={ghost ? "ghost" : "primary"} facing="environment" name="vehicle_photo.jpg" busy={busy} onPhoto={onPhoto}
      title="Take a photo of the car" hint="Stand back so the whole car and its plate number can be read. The photo is taken with your camera; you cannot choose one from your files." />
  );
}

/** The driver's licence can be photographed now or chosen from the phone's gallery or the computer's files. */
function LicenceChoices({ have, busy, onFile }: { have: boolean; busy: boolean; onFile: (f: File) => void }) {
  return (
    <>
      <CameraButton label={have ? "Retake" : "Take a photo"} kind={have ? "ghost" : "primary"} facing="environment" name="drivers_licence.jpg" busy={busy} onPhoto={onFile}
        title="Take a photo of your licence" hint="Lay the licence flat in good light and fill the frame, so the number and your name can be read." />
      <UploadButton label={have ? "Replace" : "Choose from files"} accept={IMAGES} onFile={onFile} busy={busy} kind="ghost" />
    </>
  );
}

interface Props extends StepProps {
  busyKind: string | null;
  /** What went wrong with the last upload, if anything: shown beside that document and kept until the next try. */
  uploadProblem: UploadProblem | null;
  /** Prepares and sends one picture (or PDF) as the document of this kind. */
  onUpload: (kind: DocKind, file: File) => void;
  /** When staff asked for changes: only these documents are shown. Left out, every document is. */
  only?: string[];
}

export function DocumentsStep({ d, set, problems, arr, busyKind, uploadProblem, onUpload, only }: Props) {
  const need = neededDocuments(arr?.code ?? d.arrangement).filter((k) => !only || only.includes(k));
  const licence = useAvailability("drivers_licence", d.licenceNumber.trim().toUpperCase(), need.includes("drivers_licence") && d.licenceNumber.trim().length >= 4);
  // OFF (22 Oct 2026): the licence is no longer checked while a driver applies (only the admin inspection page asks QoreID), so the form asks nothing.
  const lic = useLicenceCheck(d.licenceNumber, false);
  const up = d.uploads;
  const err = (k: string) => <ErrorText>{problems[k]}</ErrorText>;
  const sent = (k: string) => (uploadProblem?.kind === k ? <ErrorText>{uploadProblem.message}</ErrorText> : null);
  const expiryMin = tomorrowIso();

  return (
    <>
      {need.includes("drivers_licence") ? (
        <DocCard title="Driver's licence" done={!!up.drivers_licence}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Licence number" name="licence_number" value={d.licenceNumber} onChange={(v) => set({ licenceNumber: v.toUpperCase() })} placeholder="ABC12345AA01" onBlur={() => void lic.check()}
              error={problems.licenceNumber ?? (licence === "taken" ? VERIFY_MESSAGES.inUse : lic.state === "not_found" ? VERIFY_MESSAGES.licenceNotFound : lic.state === "limit" ? lic.message ?? null : null)}
              status={lic.state === "checking" ? "checking" : lic.state === "verified" ? "ok" : lic.state === "pending" ? null : availabilityStatus(licence)} okText={lic.state === "verified" ? "Found in the official record." : "Available."}
              hint={lic.state === "pending" ? "We are confirming your licence number. You can carry on." : undefined} />
            <Field label="Expiry date" name="licence_expiry" type="date" value={d.licenceExpiry} onChange={(v) => set({ licenceExpiry: v })} min={expiryMin} max={latestExpiryIso("drivers_licence")} error={problems.licenceExpiry} />

          </div>
          {up.drivers_licence
            ? <div className="flex flex-col gap-2.5"><FileRow name={up.drivers_licence.name} action={null} /><div className="flex flex-wrap gap-2"><LicenceChoices have busy={busyKind === "drivers_licence"} onFile={(f) => onUpload("drivers_licence", f)} /></div></div>
            : <div className="flex flex-wrap items-center gap-3"><LicenceChoices have={false} busy={busyKind === "drivers_licence"} onFile={(f) => onUpload("drivers_licence", f)} />{err("drivers_licence")}</div>}
          {sent("drivers_licence")}
        </DocCard>
      ) : null}

      {need.includes("lassdri") ? (
        <DocCard title="LASDRI card" done={!!up.lassdri} note="A clear photo of the front of your LASDRI card. Make sure the number and your name can be read.">
          {up.lassdri
            ? <FileRow name={up.lassdri.name} action={<UploadButton label="Replace" accept={IMAGES} onFile={(f) => onUpload("lassdri", f)} busy={busyKind === "lassdri"} />} />
            : <div className="flex flex-wrap items-center gap-3"><UploadButton label="Add the front of the card" accept={IMAGES} onFile={(f) => onUpload("lassdri", f)} busy={busyKind === "lassdri"} kind="primary" />{err("lassdri_file")}</div>}
          {sent("lassdri")}
        </DocCard>
      ) : null}

      {need.includes("vehicle_photo") ? (
        <DocCard title="Vehicle photo" done={!!up.vehicle_photo} note="A clear photo of the car showing the plate number. Take it with your camera.">
          {up.vehicle_photo
            ? <FileRow name={up.vehicle_photo.name} action={<VehicleCamera label="Retake" ghost busy={busyKind === "vehicle_photo"} onPhoto={(f) => onUpload("vehicle_photo", f)} />} />
            : <div className="flex flex-wrap items-center gap-3"><VehicleCamera label="Take photo" busy={busyKind === "vehicle_photo"} onPhoto={(f) => onUpload("vehicle_photo", f)} />{err("vehicle_photo")}</div>}
          {sent("vehicle_photo")}
        </DocCard>
      ) : null}

      {need.includes("insurance") ? (
        <DocCard title="Insurance policy" done={!!up.insurance}
          note="Required. A photo of your current motor insurance policy or certificate for this car (a JPEG, PNG or WebP photo, or a PDF, up to 8 MB). The expiry date must be in the future.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Policy number" name="insurance_number" value={d.insuranceNumber} onChange={(v) => set({ insuranceNumber: v })} placeholder="Policy number" error={problems.insuranceNumber} />
            <Field label="Expiry date" name="insurance_expiry" type="date" value={d.insuranceExpiry} onChange={(v) => set({ insuranceExpiry: v })} min={expiryMin} max={latestExpiryIso("insurance")} error={problems.insuranceExpiry} />
          </div>
          {up.insurance
            ? <FileRow name={up.insurance.name} action={<UploadButton label="Replace" accept={IMAGES_OR_PDF} onFile={(f) => onUpload("insurance", f)} busy={busyKind === "insurance"} />} />
            : <div className="flex flex-wrap items-center gap-3"><UploadButton label="Choose file" accept={IMAGES_OR_PDF} onFile={(f) => onUpload("insurance", f)} busy={busyKind === "insurance"} kind="primary" />{err("insurance")}</div>}
          {sent("insurance")}
        </DocCard>
      ) : null}

      {need.length === 0 ? <Notice tone="info">No documents are needed for this option.</Notice> : null}
    </>
  );
}
