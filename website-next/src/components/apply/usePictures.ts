"use client";

import { useCallback, useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { uploadFile } from "@/lib/driverApi";
import type { DocKind } from "@/lib/applyRules";
import { isPdf, MAX_UPLOAD_BYTES, PictureError, preparePicture } from "@/lib/image";
import type { Draft } from "./draft";

/**
 * Preparing and sending the pictures: each is shrunk in the browser, uploaded, and its id kept in the draft. One upload at a time.
 * `onProblem` gets the words to show when one fails; `onChanged` is called after one succeeds.
 */
export function usePictures(setDraft: Dispatch<SetStateAction<Draft>>, onProblem: (message: string | null) => void, onChanged: () => void) {
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const keep = useCallback((kind: string, id: string, name: string) => {
    setDraft((d) => ({ ...d, uploads: { ...d.uploads, [kind]: { id, name } } }));
    onChanged();
  }, [setDraft, onChanged]);

  /** Runs one upload; refuses a second while one is going, and shows what went wrong. */
  const guarded = useCallback(async (kind: string, failure: string, work: () => Promise<void>) => {
    if (busyKind) return;
    setBusyKind(kind); onProblem(null);
    try { await work(); } catch (e) { onProblem((e as Error).message || failure); } finally { setBusyKind(null); }
  }, [busyKind, onProblem]);

  const upload = useCallback((kind: DocKind | "selfie", file: File) => guarded(kind, "That photo could not be used. Please try another.", async () => {
    let blob: Blob = file, name = `${kind}.jpg`;
    if (kind === "insurance" && isPdf(file)) { // a PDF goes as it is, up to the server's limit
      if (file.size > MAX_UPLOAD_BYTES) throw new PictureError("That file is too big (8 MB at most).");
      name = "insurance.pdf";
    } else blob = await preparePicture(file);
    const { id } = await uploadFile(blob, name);
    keep(kind, id, file.name || name);
    if (kind === "selfie") setPreview(URL.createObjectURL(blob));
  }), [guarded, keep]);

  const remove = useCallback((kind: string) => setDraft((d) => { const uploads = { ...d.uploads }; delete uploads[kind]; return { ...d, uploads }; }), [setDraft]);

  return { busyKind, preview, upload, remove };
}
