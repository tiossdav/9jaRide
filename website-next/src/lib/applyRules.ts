/** The same rules the driver app and the server apply, so a mistake is caught beside the field instead of after "Send application". */

export const onlyDigits = (v: string, max: number) => v.replace(/\D/g, "").slice(0, max);

/**
 * A Nigerian mobile number as the form keeps it: 11 digits with the leading 0. A browser may fill it in international form (+234 803 000 0010,
 * 2348030000010); that becomes 08030000010 instead of being cut off at 11 digits and ending up wrong. Typing is unchanged.
 */
export const nationalPhone = (v: string) => {
  const digits = v.replace(/\D/g, "");
  return digits.startsWith("234") && digits.length >= 13 ? ("0" + digits.slice(3)).slice(0, 11) : digits.slice(0, 11);
};

/** An 11-digit Nigerian mobile number written the way people write it: 0803 000 0010. */
export const phoneOk = (v: string) => /^0\d{10}$/.test(v);

/** "08030000010" shown as "0803 000 0010". */
export const spacedPhone = (d: string) => [d.slice(0, 4), d.slice(4, 7), d.slice(7, 11)].filter(Boolean).join(" ");

export const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

/** Three letters, three digits, two letters (ABC-123XY). Capitals and the hyphen are put in for the person. */
export const PLATE_MESSAGE = "The plate number must look like ABC-123XY: three letters, three digits, then two letters.";
export const cleanPlate = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
export const plateOk = (v: string) => /^[A-Z]{3}[0-9]{3}[A-Z]{2}$/.test(cleanPlate(v));
export const showPlate = (v: string) => { const p = cleanPlate(v); return p.length <= 3 ? p : `${p.slice(0, 3)}-${p.slice(3)}`; };

/** A date typed as day / month / year, or picked from the browser's date box (yyyy-mm-dd). Returns yyyy-mm-dd or null. */
export function toIsoDate(v: string): string | null {
  const t = v.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const dmy = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(t);
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; } else if (dmy) { d = +dmy[1]; m = +dmy[2]; y = +dmy[3]; } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** yyyy-mm-dd for a date as the person's own clock shows it (toISOString uses UTC, which is a day off around midnight in Nigeria). */
function localIso(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const todayIso = (now: Date = new Date()) => localIso(now);
/** The earliest date that is still in the future: the least an expiry date may be. */
export const tomorrowIso = (now: Date = new Date()) => { const d = new Date(now); d.setDate(d.getDate() + 1); return localIso(d); };
/** The same calendar day `years` years away (29 February becomes 28 February in a year that has none). */
function shiftYears(now: Date, years: number): string {
  const y = now.getFullYear() + years, m = now.getMonth(), day = now.getDate();
  const shifted = new Date(y, m, day);
  return shifted.getMonth() === m ? localIso(shifted) : localIso(new Date(y, m + 1, 0));
}
/** The latest date of birth of someone who is 18 today. */
export const adultLimitIso = (now: Date = new Date()) => shiftYears(now, -18);
/** At least 18 today, by the same calendar day the date box uses as its latest choice (both go by the person's own clock), and not before 1900. */
export const isAdult = (iso: string, now: Date = new Date()) => iso >= "1900-01-01" && iso <= adultLimitIso(now);
export const isFuture = (iso: string, now: Date = new Date()) => iso > todayIso(now);

/** How far ahead an expiry date can believably be: a driver's licence lasts up to 10 years, a motor insurance policy up to 3. The server applies the same limits. */
export const EXPIRY_YEARS = { drivers_licence: 10, insurance: 3 } as const;
export const latestExpiryIso = (kind: keyof typeof EXPIRY_YEARS, now: Date = new Date()) => shiftYears(now, EXPIRY_YEARS[kind]);
export const isTooFarAway = (iso: string, kind: keyof typeof EXPIRY_YEARS, now: Date = new Date()) => iso > latestExpiryIso(kind, now);

/** The share of earnings that goes toward someone else's car: 1% to 90%, sent to the server in basis points. */
/** A car still being paid for: the driver chooses 0% to 50% of their net earnings. */
export const payShareOk = (v: string) => { const n = Number(v); return v.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 50; };
export const shareOk = (v: string) => { const n = Number(v); return v.trim() !== "" && Number.isFinite(n) && n >= 1 && n <= 90; };
export const shareBps = (v: string) => Math.round(Number(v) * 100);
/** What is still owed on the car, typed in naira (commas allowed), as kobo. */
export const owedKobo = (v: string) => Math.round(Number(v.replace(/,/g, "")) * 100);
export const owedOk = (v: string) => { const k = owedKobo(v); return v.trim() !== "" && Number.isFinite(k) && k >= 100 && k <= 100_000_000_000; };

/** What a business expects each day, typed in naira (commas allowed), as kobo: between 1 naira and 10 million naira. */
export const dailyKobo = (v: string) => Math.round(Number(v.replace(/,/g, "")) * 100);
export const dailyOk = (v: string) => { const k = dailyKobo(v); return v.trim() !== "" && Number.isFinite(k) && k >= 100 && k <= 1_000_000_000; };
/** A time of day, like 18:00, as a time field gives it. */
export const deadlineOk = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export type DocKind = "drivers_licence" | "lassdri" | "vehicle_photo" | "insurance";

/** A driver who brings a car also proves the car and its insurance; one who is given a vehicle only proves who they are. */
export function neededDocuments(arrangement: string): DocKind[] {
  const person: DocKind[] = ["drivers_licence", "lassdri"];
  return arrangement === "platform_plan" || arrangement === "business_vehicle" ? person : [...person, "vehicle_photo", "insurance"];
}

/** Shown only if the server does not send the types on offer. */
export const CATEGORIES = [{ code: "regular", label: "Regular" }, { code: "comfort", label: "Comfort" }] as const;
