"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { uploadFile } from "@/lib/driverApi";
import type { DocKind } from "@/lib/applyRules";
import { PictureError, preparePicture } from "@/lib/image";
import { inspectFile } from "@/lib/uploadRules";
import type { Draft } from "./draft";

/** What went wrong with one document, to be shown beside that document (not in a box at the bottom that vanishes when the person types). */
export interface UploadProblem { kind: string; message: string }

/**
 * Preparing and sending the pictures: each is checked, shrunk in the browser, uploaded, and its id kept in the draft. One upload at a time.
 *
 *  - The check looks at the file itself (its first bytes and size), not its name or the type the browser reports: the file picker's "accept" setting
 *    is only a suggestion.
 *  - A document is marked as added only after the server has answered with its id. If sending a replacement fails, the document that was there stays.
 *  - Choosing the very same file again for the same document does nothing (the server also gives back the same id for the same bytes).
 *  - "One at a time" is a flag held outside the page's state, so two quick picks cannot both get through before the page redraws.
 */
export function usePictures(uploads: Draft["uploads"], setDraft: Dispatch<SetStateAction<Draft>>, onChanged: () => void) {
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const working = useRef(false);
  const stored = useRef(uploads);
  const lastFile = useRef<Record<string, string>>({}); // per document: the file that was last stored for it
  useEffect(() => { stored.current = uploads; }, [uploads]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const keep = useCallback((kind: string, id: string, name: string) => {
    setDraft((d) => ({ ...d, uploads: { ...d.uploads, [kind]: { id, name } } }));
    onChanged();
  }, [setDraft, onChanged]);

  const upload = useCallback(async (kind: DocKind | "selfie", file: File) => {
    if (working.current) return;
    const signature = `${file.name}|${file.size}|${file.lastModified}`;
    if (stored.current[kind] && lastFile.current[kind] === signature) {
      setProblem({ kind, message: "You already added this photo. Choose a different one to replace it." });
      return;
    }
    working.current = true; setBusyKind(kind); setProblem(null);
    try {
      const verdict = await inspectFile(file, kind === "insurance");
      if (!verdict.ok) throw new PictureError(verdict.message);
      // a PDF goes as it is (insurance only); a picture is turned the right way up, shrunk and sent as a JPEG
      const blob: Blob = verdict.kind === "pdf" ? file : await preparePicture(file);
      const { id } = await uploadFile(blob, verdict.kind === "pdf" ? "insurance.pdf" : `${kind}.jpg`);
      keep(kind, id, file.name || `${kind}.${verdict.kind === "pdf" ? "pdf" : "jpg"}`);
      lastFile.current[kind] = signature;
      if (kind === "selfie") setPreview(URL.createObjectURL(blob));
    } catch (e) {
      setProblem({ kind, message: (e as Error).message || "That photo could not be used. Please try another." });
    } finally { working.current = false; setBusyKind(null); }
  }, [keep]);

  const remove = useCallback((kind: string) => setDraft((d) => { const next = { ...d.uploads }; delete next[kind]; return { ...d, uploads: next }; }), [setDraft]);
  const clearProblem = useCallback(() => setProblem(null), []);

  return { busyKind, preview, problem, clearProblem, upload, remove };
}
