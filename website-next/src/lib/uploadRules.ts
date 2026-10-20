import { pictureSize, sniffKind, tooLarge } from "./imageInfo";
import type { PictureKind } from "./imageInfo";

/** What the server takes: one file of at most 8 MB (pictures are shrunk to fit, a PDF is sent as it is). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** The biggest picture the form will try to shrink. Phone photos are 2 to 12 MB; much more than this is not a photo of a document. */
export const MAX_PICTURE_INPUT_BYTES = 30 * 1024 * 1024;
/** Enough of the start of a file to read its type and, for a JPEG, its frame header (after any camera data). */
const HEAD_BYTES = 256 * 1024;

export type Verdict = { ok: true; kind: "image" | "pdf" } | { ok: false; message: string };

/** The few things the check needs from a File, so it can be tested without a browser. */
export interface Pickable { size: number; slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> } }

const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;
const IMAGE_KINDS: PictureKind[] = ["jpeg", "png", "webp", "gif", "bmp", "heic", "avif"];

/**
 * Looks at what the person picked before anything is sent or opened. The file picker's "accept" setting only suggests what to show, so this is the
 * real check: from the file's own bytes, not its name or the type the browser reports. A PDF is allowed only where `allowPdf` says so (the insurance policy).
 */
export async function inspectFile(file: Pickable, allowPdf: boolean): Promise<Verdict> {
  if (!file.size) return { ok: false, message: "That file is empty. Choose another one." };
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const kind = sniffKind(head);
  if (kind === "pdf") {
    if (!allowPdf) return { ok: false, message: "A PDF can only be used for the insurance policy. For this document, add a photo." };
    if (file.size > MAX_UPLOAD_BYTES) return { ok: false, message: `That file is too big (${mb(MAX_UPLOAD_BYTES)} at most).` };
    return { ok: true, kind: "pdf" };
  }
  if (!kind || !IMAGE_KINDS.includes(kind)) {
    return { ok: false, message: allowPdf ? "That file is not a photo or a PDF. Use a JPEG, PNG or WebP photo, or a PDF." : "That file is not a photo. Use a JPEG, PNG or WebP photo." };
  }
  if (file.size > MAX_PICTURE_INPUT_BYTES) return { ok: false, message: `That photo is too big (${mb(MAX_PICTURE_INPUT_BYTES)} at most). Take it again with a lower quality setting.` };
  const size = pictureSize(head);
  if (size && tooLarge(size)) return { ok: false, message: "That photo is far too large to use. Take it again with a lower resolution setting." };
  return { ok: true, kind: "image" };
}
