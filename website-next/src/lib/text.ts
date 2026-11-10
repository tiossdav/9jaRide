/**
 * Capital letter at the start of every word ("ada obi" -> "Ada Obi", "ade-bayo" -> "Ade-Bayo"). Only the first letter of a word is touched: what was typed after it
 * is left alone, so "McDonald" and "O'Neil" stay as they are, and a person who types a word in capitals keeps it in capitals. The text keeps its length.
 */
export function capitaliseWords(text: string): string {
  return text.replace(/(^|[\s\-/(])(\p{Ll})/gu, (m, before: string, letter: string) => {
    const up = letter.toLocaleUpperCase();
    return up.length === letter.length ? before + up : m; // a letter whose capital is longer (like "ß") is left as typed, so the cursor stays put
  });
}
