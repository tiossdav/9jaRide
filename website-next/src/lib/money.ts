/**
 * Money typed into a box: shown with thousands separators as it is typed (1000 becomes 1,000), kept as plain digits for everything else.
 * This is presentation only. The number that is sent to the server is made by `amountToKobo` from the digits, and the server checks it again.
 */

/** What was typed, cleaned and grouped, and where the cursor should go so editing in the middle feels natural. */
export function formatMoneyInput(raw: string, caret: number, decimals: boolean): { text: string; caret: number } {
  // whole naira only: anything after a decimal point is dropped (a pasted "1,000.50" is 1,000, never 100,050)
  if (!decimals && raw.includes(".")) { const cut = raw.indexOf("."); raw = raw.slice(0, cut); caret = Math.min(caret, cut); }
  // how many digits (and decimal points) were before the cursor: that is what has to stay before it
  const significant = (s: string) => (decimals ? /[0-9.]/ : /[0-9]/).test(s);
  let before = 0;
  for (let i = 0; i < Math.min(caret, raw.length); i++) if (significant(raw[i])) before++;

  let clean = "";
  let seenDot = false;
  let decimalsKept = 0;
  const keep: boolean[] = []; // for each character of `clean`, whether it counts as "before the cursor"
  let counted = 0;
  for (const ch of raw) {
    if (/[0-9]/.test(ch)) {
      if (seenDot) { if (decimalsKept >= 2) { counted++; continue; } decimalsKept++; }
      clean += ch; keep.push(counted < before); counted++;
    } else if (ch === "." && decimals && !seenDot) {
      seenDot = true; clean += ch; keep.push(counted < before); counted++;
    } else if (ch === "." && decimals) { counted++; }
  }
  // no leading zeros ("007" is 7, "0.5" stays), but a lone zero stays
  let lead = 0;
  while (lead < clean.length - 1 && clean[lead] === "0" && clean[lead + 1] !== ".") lead++;
  clean = clean.slice(lead); const kept = keep.slice(lead);
  const dot = clean.indexOf(".");
  const intPart = dot === -1 ? clean : clean.slice(0, dot);
  const rest = dot === -1 ? "" : clean.slice(dot);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  // the cursor goes after the same number of digits as before, counting the commas now in the way
  const wanted = kept.filter(Boolean).length;
  let pos = 0, seen = 0;
  const text = grouped + rest;
  while (pos < text.length && seen < wanted) { if (text[pos] !== ",") seen++; pos++; }
  return { text, caret: pos };
}

/** Naira typed as "2,500,000" or "2500.50" as kobo, or NaN when it is not an amount (an empty box is NaN too, never zero). */
export function amountToKobo(text: string): number {
  const t = text.replace(/,/g, "").trim();
  if (t === "" || !/^\d+(\.\d{0,2})?$/.test(t)) return NaN;
  return Math.round(Number(t) * 100);
}
