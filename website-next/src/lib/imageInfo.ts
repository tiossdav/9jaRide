/**
 * The size of a picture, read from its first bytes without opening it. The browser has to unpack a whole picture into memory to look at it
 * (width x height x 4 bytes), so an enormous one can freeze or crash the tab; this lets the form refuse it first, in words.
 * The server has the same reader (backend/src/files/image-info.ts) and refuses the same pictures.
 */
export interface PictureSize { width: number; height: number }

export type PictureKind = "jpeg" | "png" | "webp" | "gif" | "bmp" | "heic" | "avif" | "pdf";

const ascii = (b: Uint8Array, at: number, text: string) => text.split("").every((c, i) => b[at + i] === c.charCodeAt(0));

/** What a file is, from its first bytes (never from its name or the type the browser reports). Null when it is none of these. */
export function sniffKind(b: Uint8Array): PictureKind | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 8 && b[0] === 0x89 && ascii(b, 1, "PNG") && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length > 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (b.length > 5 && ascii(b, 0, "%PDF-")) return "pdf";
  if (b.length > 6 && ascii(b, 0, "GIF8")) return "gif";
  if (b.length > 2 && b[0] === 0x42 && b[1] === 0x4d) return "bmp";
  if (b.length > 12 && ascii(b, 4, "ftyp")) {
    if (ascii(b, 8, "avif") || ascii(b, 8, "avis")) return "avif";
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].some((brand) => ascii(b, 8, brand))) return "heic";
  }
  return null;
}

/** Width and height of a JPEG, PNG or WebP, or null when the bytes do not say (a truncated file, or a kind this does not read). */
export function pictureSize(b: Uint8Array): PictureSize | null {
  const kind = sniffKind(b);
  if (kind === "png") {
    if (b.length < 24 || !ascii(b, 12, "IHDR")) return null;
    const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    return { width: u32(16), height: u32(20) };
  }
  if (kind === "jpeg") {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; } // padding
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // markers with no length
      if (marker === 0xd9) return null; // end of picture before any frame header
      const length = (b[i + 2] << 8) | b[i + 3];
      // a frame header (SOF0..SOF15) holds the size; C4 (huffman table), C8 and CC are not frame headers
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
      }
      if (length < 2) return null;
      i += 2 + length;
    }
    return null;
  }
  if (kind === "webp") {
    if (ascii(b, 12, "VP8 ") && b.length >= 30) {
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
    }
    if (ascii(b, 12, "VP8L") && b.length >= 25) {
      if (b[20] !== 0x2f) return null;
      return { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    }
    if (ascii(b, 12, "VP8X") && b.length >= 30) {
      return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    }
  }
  return null;
}

/** The most pixels a picture may hold (about 100 megapixels) and the longest side: far above any phone's normal photo, far below a decompression bomb. */
export const MAX_PICTURE_PIXELS = 100_000_000;
export const MAX_PICTURE_SIDE = 16_000;

export function tooLarge(size: PictureSize): boolean {
  return size.width < 1 || size.height < 1 || size.width > MAX_PICTURE_SIDE || size.height > MAX_PICTURE_SIDE || size.width * size.height > MAX_PICTURE_PIXELS;
}
