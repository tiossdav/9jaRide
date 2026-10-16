/** Phone cameras make 5 to 12 MB photos and the server accepts 8 MB. Pictures are shrunk here, turned the right way up, and sent as JPEG. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 1800;

export class PictureError extends Error {}

async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PictureError("That photo could not be read. Use a JPEG, PNG or WebP picture.");
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new PictureError("That photo could not be used. Try another."))), "image/jpeg", quality));
}

async function fit(bitmap: ImageBitmap): Promise<Blob> {
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PictureError("That photo could not be used. Try another.");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.85, 0.7, 0.55]) { const b = await toJpeg(canvas, q); if (b.size <= MAX_UPLOAD_BYTES) return b; }
  throw new PictureError("That photo is too large. Try a smaller one.");
}

/** A picture, ready to send. */
export async function preparePicture(file: File): Promise<Blob> {
  return fit(await decode(file));
}

/** The front and back of a card, one above the other in a single picture (the server keeps one picture per document). */
export async function joinPictures(front: File, back: File): Promise<Blob> {
  const [a, b] = await Promise.all([decode(front), decode(back)]);
  const width = Math.min(1400, Math.max(a.width, b.width));
  const hA = Math.round(a.height * (width / a.width)), hB = Math.round(b.height * (width / b.width));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = hA + hB + 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PictureError("Those photos could not be used. Try again.");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(a, 0, 0, width, hA);
  ctx.drawImage(b, 0, hA + 16, width, hB);
  for (const q of [0.85, 0.7, 0.55]) { const out = await toJpeg(canvas, q); if (out.size <= MAX_UPLOAD_BYTES) return out; }
  throw new PictureError("Those photos are too large. Try smaller ones.");
}

/** A PDF is sent as it is (insurance only), up to the server's limit. Anything else is treated as a picture. */
export const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
