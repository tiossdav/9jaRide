import { describe, expect, it } from "vitest";
import { capitaliseWords } from "./text";

describe("capitaliseWords", () => {
  it("capitalises every word", () => {
    expect(capitaliseWords("ada obi")).toBe("Ada Obi");
    expect(capitaliseWords("12 allen avenue, ikeja")).toBe("12 Allen Avenue, Ikeja");
  });
  it("capitalises after a hyphen or slash", () => {
    expect(capitaliseWords("ade-bayo")).toBe("Ade-Bayo");
    expect(capitaliseWords("flat 3/b")).toBe("Flat 3/B");
    expect(capitaliseWords("toyota corolla (silver)")).toBe("Toyota Corolla (Silver)");
  });
  it("leaves the rest of a word as typed", () => {
    expect(capitaliseWords("mcDonald")).toBe("McDonald");
    expect(capitaliseWords("o'neil")).toBe("O'neil");
    expect(capitaliseWords("TOYOTA corolla")).toBe("TOYOTA Corolla");
  });
  it("handles empty text, spaces and accents, and never changes the length", () => {
    expect(capitaliseWords("")).toBe("");
    expect(capitaliseWords("  ada")).toBe("  Ada");
    expect(capitaliseWords("émile zola")).toBe("Émile Zola");
    expect(capitaliseWords("straße")).toBe("Straße");
    for (const s of ["ada obi", "ß x", "o'neil", "a-b c/d"]) expect(capitaliseWords(s).length).toBe(s.length);
  });
});
