import { MAX_PICTURE_PIXELS } from "./imageInfo";
import { MAX_UPLOAD_BYTES } from "./uploadRules";

/** Phone cameras make 5 to 12 MB photos and the server accepts 8 MB. Pictures are shrunk here, turned the right way up, and sent as JPEG. */
const MAX_SIDE = 1800;

export class PictureError extends Error {}

async function decode(file: Blob): Promise<ImageBitmap> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PictureError("That photo could not be read. Use a JPEG, PNG or WebP picture.");
  }
  // a kind of picture whose size could not be read from its first bytes (HEIC, AVIF): the real size is only known now
  if (bitmap.width * bitmap.height > MAX_PICTURE_PIXELS) { bitmap.close(); throw new PictureError("That photo is far too large to use. Take it again with a lower resolution setting."); }
  return bitmap;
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
  bitmap.close();
  for (const q of [0.85, 0.7, 0.55]) { const b = await toJpeg(canvas, q); if (b.size <= MAX_UPLOAD_BYTES) return b; }
  throw new PictureError("That photo is too large. Try a smaller one.");
}

/** A picture, ready to send. */
export async function preparePicture(file: File): Promise<Blob> {
  return fit(await decode(file));
}
