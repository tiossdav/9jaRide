import { describe, expect, it } from "vitest";
import { MAX_PICTURE_PIXELS, pictureSize, sniffKind, tooLarge } from "./imageInfo";

const u8 = (...n: number[]) => Uint8Array.from(n);
const text = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];

function png(width: number, height: number) {
  return u8(0x89, ...text("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...text("IHDR"), ...be32(width), ...be32(height), 8, 6, 0, 0, 0, 0, 0, 0, 0);
}

/** A JPEG with a camera-data segment (APP1) of the given size before the frame header, as a phone's photo has. */
function jpeg(width: number, height: number, cameraBytes = 0, frame = 0xc0) {
  const app1 = cameraBytes ? [0xff, 0xe1, ((cameraBytes + 2) >> 8) & 255, (cameraBytes + 2) & 255, ...new Array(cameraBytes).fill(0x45)] : [];
  const sof = [0xff, frame, 0, 17, 8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return u8(0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, ...app1, ...sof, 0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0);
}

describe("sniffKind: what a file is, from its first bytes", () => {
  it("recognises the kinds the form works with", () => {
    expect(sniffKind(jpeg(10, 10))).toBe("jpeg");
    expect(sniffKind(png(10, 10))).toBe("png");
    expect(sniffKind(u8(...text("RIFF"), 0, 0, 0, 0, ...text("WEBP"), ...text("VP8 "), 0, 0, 0, 0))).toBe("webp");
    expect(sniffKind(u8(...text("%PDF-1.7"), 10))).toBe("pdf");
    expect(sniffKind(u8(...text("GIF89a"), 1, 0))).toBe("gif");
    expect(sniffKind(u8(...text("BM"), 0, 0, 0, 0))).toBe("bmp");
    expect(sniffKind(u8(0, 0, 0, 24, ...text("ftypheic"), 0, 0, 0, 0))).toBe("heic");
    expect(sniffKind(u8(0, 0, 0, 24, ...text("ftypavif"), 0, 0, 0, 0))).toBe("avif");
  });

  it("does not trust anything but the bytes: text, an empty file and a renamed program are none of these", () => {
    expect(sniffKind(u8(...text("hello, this is not a picture")))).toBeNull();
    expect(sniffKind(u8())).toBeNull();
    expect(sniffKind(u8(...text("MZ"), 0x90, 0, 3, 0, 0, 0))).toBeNull();
  });
});

describe("pictureSize: the size, without opening the picture", () => {
  it("reads a PNG", () => expect(pictureSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 }));

  it("reads a JPEG, also when camera data comes first and for the progressive kind", () => {
    expect(pictureSize(jpeg(4000, 3000))).toEqual({ width: 4000, height: 3000 });
    expect(pictureSize(jpeg(4000, 3000, 60_000))).toEqual({ width: 4000, height: 3000 });
    expect(pictureSize(jpeg(800, 600, 0, 0xc2))).toEqual({ width: 800, height: 600 });
  });

  it("reads the three kinds of WebP", () => {
    const riff = (chunk: number[]) => u8(...text("RIFF"), 0, 0, 0, 0, ...text("WEBP"), ...chunk);
    const lossy = riff([...text("VP8 "), 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(480)]);
    expect(pictureSize(lossy)).toEqual({ width: 640, height: 480 });
    const extended = riff([...text("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...[1279 & 255, 1279 >> 8, 0], ...[719 & 255, 719 >> 8, 0]]);
    expect(pictureSize(extended)).toEqual({ width: 1280, height: 720 });
    // lossless: width-1 and height-1 packed in 14 bits each
    const w = 500 - 1, h = 300 - 1;
    const bits = [w & 255, (w >> 8) | ((h & 3) << 6), (h >> 2) & 255, (h >> 10) & 15];
    expect(pictureSize(riff([...text("VP8L"), 5, 0, 0, 0, 0x2f, ...bits]))).toEqual({ width: 500, height: 300 });
  });

  it("says nothing for a truncated file or a kind it does not read", () => {
    expect(pictureSize(png(10, 10).subarray(0, 18))).toBeNull();
    expect(pictureSize(u8(0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text("JFIF")))).toBeNull();
    expect(pictureSize(u8(...text("GIF89a"), 1, 0, 1, 0))).toBeNull();
  });
});

describe("tooLarge", () => {
  it("accepts every ordinary photo, however sharp", () => {
    expect(tooLarge({ width: 1800, height: 1350 })).toBe(false);
    expect(tooLarge({ width: 4032, height: 3024 })).toBe(false);
    expect(tooLarge({ width: 8000, height: 12000 })).toBe(false); // 96 megapixels: the full-size mode of a high-end phone
  });
  it("refuses a picture that would fill the browser's memory", () => {
    expect(tooLarge({ width: 30_000, height: 100 })).toBe(true);
    expect(tooLarge({ width: 12_000, height: 12_000 })).toBe(true);
    expect(tooLarge({ width: 9000, height: 12000 })).toBe(true); // 108 megapixels: the phone's own normal mode takes far less
    expect(MAX_PICTURE_PIXELS).toBe(100_000_000);
    expect(tooLarge({ width: 0, height: 10 })).toBe(true);
  });
});
