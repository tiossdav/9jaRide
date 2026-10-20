import { describe, expect, it } from "vitest";
import { EXPIRY_YEARS, adultLimitIso, isAdult, isFuture, isTooFarAway, latestExpiryIso, toIsoDate, tomorrowIso } from "./applyRules";

// Dates are built from the parts of the person's own clock (year, month, day, hour), so these checks mean the same in any time zone.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);

describe("dates go by the person's own clock", () => {
  it("tomorrow is the next calendar day, also just after midnight and at the end of the year", () => {
    expect(tomorrowIso(at(2026, 10, 21, 0, 30))).toBe("2026-10-22");
    expect(tomorrowIso(at(2026, 10, 20, 23, 30))).toBe("2026-10-21");
    expect(tomorrowIso(at(2026, 12, 31, 23, 30))).toBe("2027-01-01");
    expect(tomorrowIso(at(2028, 2, 28))).toBe("2028-02-29");
  });

  it("an expiry date has to be after today", () => {
    const now = at(2026, 10, 21, 0, 30);
    expect(isFuture("2026-10-21", now)).toBe(false);
    expect(isFuture("2026-10-22", now)).toBe(true);
    expect(isFuture(tomorrowIso(now), now)).toBe(true);
  });

  it("the latest birthday the date box offers is a birthday the check accepts (no gap just after midnight)", () => {
    for (const now of [at(2026, 10, 21, 0, 30), at(2026, 10, 20, 23, 59), at(2027, 3, 1, 0, 5), at(2028, 2, 29, 0, 30)]) {
      const latest = adultLimitIso(now);
      expect(isAdult(latest, now)).toBe(true);
      // and the day after it is too young
      const next = new Date(Number(latest.slice(0, 4)), Number(latest.slice(5, 7)) - 1, Number(latest.slice(8, 10)) + 1);
      const nextIso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
      expect(isAdult(nextIso, now)).toBe(false);
    }
  });

  it("18 years is counted by calendar day; 29 February counts as 28 February in a year without one", () => {
    expect(adultLimitIso(at(2026, 10, 21))).toBe("2008-10-21");
    expect(adultLimitIso(at(2028, 2, 29))).toBe("2010-02-28");
    expect(adultLimitIso(at(2026, 2, 28))).toBe("2008-02-28");
  });

  it("nobody born before 1900 is believed", () => {
    expect(isAdult("1899-12-31", at(2026, 10, 21))).toBe(false);
    expect(isAdult("1900-01-01", at(2026, 10, 21))).toBe(true);
  });
});

describe("an expiry date that is believable", () => {
  it("a licence may run up to 10 years ahead and a policy up to 3", () => {
    const now = at(2026, 10, 21);
    expect(EXPIRY_YEARS).toEqual({ drivers_licence: 10, insurance: 3 });
    expect(latestExpiryIso("drivers_licence", now)).toBe("2036-10-21");
    expect(latestExpiryIso("insurance", now)).toBe("2029-10-21");
    expect(isTooFarAway("2036-10-21", "drivers_licence", now)).toBe(false);
    expect(isTooFarAway("2036-10-22", "drivers_licence", now)).toBe(true);
    expect(isTooFarAway("9999-12-31", "insurance", now)).toBe(true);
  });
});

describe("toIsoDate", () => {
  it("reads typed days and refuses days that do not exist", () => {
    expect(toIsoDate("31/12/2027")).toBe("2027-12-31");
    expect(toIsoDate("2027-02-29")).toBeNull();
    expect(toIsoDate("2028-02-29")).toBe("2028-02-29");
  });
});
