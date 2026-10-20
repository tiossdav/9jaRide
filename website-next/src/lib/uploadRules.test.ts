import { describe, expect, it } from "vitest";
import { MAX_PICTURE_INPUT_BYTES, MAX_UPLOAD_BYTES, inspectFile } from "./uploadRules";
import type { Pickable } from "./uploadRules";

const text = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A stand-in for a picked file: its real first bytes, and any size the test needs, without holding 30 MB in memory. */
function file(head: number[], size = head.length): Pickable {
  const bytes = Uint8Array.from(head);
  return { size, slice: (a = 0, b = bytes.length) => ({ arrayBuffer: async () => bytes.slice(a, b).buffer }) };
}
const png = (w: number, h: number) => [0x89, ...text("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...text("IHDR"), ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0];
const pdf = [...text("%PDF-1.7"), 10, ...text("1 0 obj")];

describe("inspectFile: the real check behind the file box's suggestion", () => {
  it("lets an ordinary picture through", async () => {
    expect(await inspectFile(file(png(1600, 1200), 900_000), false)).toEqual({ ok: true, kind: "image" });
  });

  it("refuses an empty file", async () => {
    const v = await inspectFile(file([], 0), false);
    expect(v.ok).toBe(false);
  });

  it("refuses anything that is not a picture, whatever it is called", async () => {
    const v = await inspectFile(file(text("This is a text file pretending to be IMG_0001.jpg")), false);
    expect(v).toMatchObject({ ok: false });
    expect((v as { message: string }).message).toMatch(/not a photo/i);
  });

  it("takes a PDF only where one is allowed (the insurance policy), and only up to 8 MB", async () => {
    expect(await inspectFile(file(pdf, 2_000_000), true)).toEqual({ ok: true, kind: "pdf" });
    const notHere = await inspectFile(file(pdf, 2_000_000), false);
    expect(notHere).toMatchObject({ ok: false });
    expect((notHere as { message: string }).message).toMatch(/insurance/i);
    const big = await inspectFile(file(pdf, MAX_UPLOAD_BYTES + 1), true);
    expect(big).toMatchObject({ ok: false });
    expect((big as { message: string }).message).toMatch(/8 MB/);
    expect(await inspectFile(file(pdf, MAX_UPLOAD_BYTES), true)).toEqual({ ok: true, kind: "pdf" });
  });

  it("does not take a file as a PDF because of its name: a program renamed .pdf is refused", async () => {
    const v = await inspectFile(file([...text("MZ"), 0x90, 0, 3, 0, 0, 0, 4, 0]), true);
    expect(v).toMatchObject({ ok: false });
  });

  it("refuses a picture that is too big in bytes before the browser tries to unpack it", async () => {
    const v = await inspectFile(file(png(1600, 1200), MAX_PICTURE_INPUT_BYTES + 1), false);
    expect(v).toMatchObject({ ok: false });
    expect((v as { message: string }).message).toMatch(/30 MB/);
  });

  it("refuses a picture whose size on screen would fill the memory, and says so in words", async () => {
    const v = await inspectFile(file(png(40_000, 40_000), 3_000_000), false);
    expect(v).toMatchObject({ ok: false });
    expect((v as { message: string }).message).toMatch(/resolution/i);
  });

  it("lets a picture of a kind whose size cannot be read cheaply go on to be opened (and refused there if it cannot be)", async () => {
    expect(await inspectFile(file([0, 0, 0, 24, ...text("ftypheic"), 0, 0, 0, 0]), false)).toEqual({ ok: true, kind: "image" });
  });
});
