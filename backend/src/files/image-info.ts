/**
 * The size of a picture, read from its first bytes without decoding it. A few kilobytes of header can describe a picture that unpacks to gigabytes
 * (a "decompression bomb"); the staff who open it in the admin portal would pay for that, so such a picture is refused when it is uploaded.
 * The website has the same reader (website-next/src/lib/imageInfo.ts) and refuses the same pictures before sending them.
 */
export interface PictureSize { width: number; height: number }

const ascii = (b: Buffer, at: number, text: string) => b.length >= at + text.length && b.toString('latin1', at, at + text.length) === text;

/** Width and height of a JPEG, PNG or WebP, or null when the bytes do not say (a truncated file, or a kind this does not read). */
export function pictureSize(b: Buffer): PictureSize | null {
  if (b.length > 24 && b[0] === 0x89 && ascii(b, 1, 'PNG') && ascii(b, 12, 'IHDR')) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; } // padding
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // markers that have no length
      if (marker === 0xd9) return null; // the picture ended before any frame header
      // a frame header (SOF0..SOF15) holds the size; C4 (huffman table), C8 and CC are not frame headers
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      const length = b.readUInt16BE(i + 2);
      if (length < 2) return null;
      i += 2 + length;
    }
    return null;
  }
  if (b.length > 12 && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) {
    if (ascii(b, 12, 'VP8 ') && b.length >= 30) {
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
    if (ascii(b, 12, 'VP8L') && b.length >= 25) {
      if (b[20] !== 0x2f) return null;
      return { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    }
    if (ascii(b, 12, 'VP8X') && b.length >= 30) {
      return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    }
  }
  return null;
}

/** About 100 megapixels, and 16,000 pixels on a side: far above any phone's normal photo, far below a decompression bomb. */
export const MAX_PICTURE_PIXELS = 100_000_000;
export const MAX_PICTURE_SIDE = 16_000;

export const tooLarge = (s: PictureSize) =>
  s.width < 1 || s.height < 1 || s.width > MAX_PICTURE_SIDE || s.height > MAX_PICTURE_SIDE || s.width * s.height > MAX_PICTURE_PIXELS;
