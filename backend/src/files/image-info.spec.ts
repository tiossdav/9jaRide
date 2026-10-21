import { MAX_PICTURE_PIXELS, pictureSize, tooLarge } from './image-info';

const text = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];

const png = (w: number, h: number) => Buffer.from([0x89, ...text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...text('IHDR'), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0]);

/** A JPEG with a camera-data segment (APP1) of the given size before the frame header, as a phone's photo has. */
function jpeg(width: number, height: number, cameraBytes = 0, frame = 0xc0) {
  const app1 = cameraBytes ? [0xff, 0xe1, ((cameraBytes + 2) >> 8) & 255, (cameraBytes + 2) & 255, ...new Array(cameraBytes).fill(0x45)] : [];
  const sof = [0xff, frame, 0, 17, 8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, ...app1, ...sof, 0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
}

const riff = (chunk: number[]) => Buffer.from([...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'), ...chunk]);

describe('pictureSize: the size of a picture without opening it', () => {
  it('reads a PNG', () => expect(pictureSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 }));

  it('reads a JPEG, also when camera data comes first and for the progressive kind', () => {
    expect(pictureSize(jpeg(4000, 3000))).toEqual({ width: 4000, height: 3000 });
    expect(pictureSize(jpeg(4000, 3000, 60_000))).toEqual({ width: 4000, height: 3000 });
    expect(pictureSize(jpeg(800, 600, 0, 0xc2))).toEqual({ width: 800, height: 600 });
  });

  it('reads the three kinds of WebP', () => {
    expect(pictureSize(riff([...text('VP8 '), 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(480)]))).toEqual({ width: 640, height: 480 });
    expect(pictureSize(riff([...text('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 1279 & 255, 1279 >> 8, 0, 719 & 255, 719 >> 8, 0]))).toEqual({ width: 1280, height: 720 });
    const w = 500 - 1, h = 300 - 1; // lossless: width-1 and height-1 packed in 14 bits each
    expect(pictureSize(riff([...text('VP8L'), 5, 0, 0, 0, 0x2f, w & 255, (w >> 8) | ((h & 3) << 6), (h >> 2) & 255, (h >> 10) & 15]))).toEqual({ width: 500, height: 300 });
  });

  it('says nothing for a truncated file, text, or a kind it does not read', () => {
    expect(pictureSize(png(10, 10).subarray(0, 18))).toBeNull();
    expect(pictureSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...text('JFIF')]))).toBeNull();
    expect(pictureSize(Buffer.from('hello, this is not a picture'))).toBeNull();
    expect(pictureSize(Buffer.from([...text('GIF89a'), 1, 0, 1, 0]))).toBeNull();
  });
});

describe('tooLarge: a picture that would fill the memory of whoever opens it', () => {
  it('accepts every ordinary photo, however sharp', () => {
    expect(tooLarge({ width: 1800, height: 1350 })).toBe(false);
    expect(tooLarge({ width: 4032, height: 3024 })).toBe(false);
    expect(tooLarge({ width: 8000, height: 12000 })).toBe(false); // 96 megapixels
  });
  it('refuses a picture that is absurdly large or empty', () => {
    expect(tooLarge({ width: 30_000, height: 100 })).toBe(true);
    expect(tooLarge({ width: 12_000, height: 12_000 })).toBe(true);
    expect(tooLarge({ width: 0, height: 10 })).toBe(true);
    expect(MAX_PICTURE_PIXELS).toBe(100_000_000);
  });
});
