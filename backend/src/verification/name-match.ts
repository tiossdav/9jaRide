/**
 * Does the name a driver typed fit the name on an official record? Only a hint for the person reviewing: it never rejects anyone.
 *
 * Names are compared as sets of words, so "Ada Okafor" matches "OKAFOR, Ada" (first name then last name, or the other way round) and a middle name on
 * either side does not matter. Case, accents, hyphens and other punctuation are ignored, and a small typo in a longer word is forgiven
 * ("Adeyemi" against "Adeyemy"). The record gives a first and a last name; each must be found among the words the driver typed.
 *   match    - both the first and the last name of the record were found
 *   partial  - one of them was found
 *   mismatch - neither was found
 */
export type NameMatch = 'match' | 'partial' | 'mismatch';

const words = (s: string): string[] =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // accents
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ') // punctuation and hyphens separate words
    .split(/\s+/)
    .filter(Boolean);

/** Edit distance, stopping early once it exceeds one (only "same" and "one typo" matter here). */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const sameWord = (record: string, typed: string): boolean => record === typed || (record.length >= 5 && typed.length >= 5 && withinOneEdit(record, typed));

export function matchNames(typedFullName: string, record: { firstName: string; lastName: string }): NameMatch {
  const typed = words(typedFullName);
  const found = (name: string) => {
    const parts = words(name);
    // a record name can itself be several words ("Ngozi Mary"): every one of them must appear among the typed words
    return parts.length > 0 && parts.every((p) => typed.some((t) => sameWord(p, t)));
  };
  const first = found(record.firstName);
  const last = found(record.lastName);
  return first && last ? 'match' : first || last ? 'partial' : 'mismatch';
}
