/** Starts every word in a capital as it is typed, and leaves the rest as typed (McDonald, Ikeja GRA). For names, makes and models, colours, places. */
export const words = (v: string) => v.replace(/(^|[\s\-'(/])(\p{Ll})/gu, (_, before: string, c: string) => before + c.toUpperCase());

/** Starts the text, and each sentence in it, with a capital, and leaves the rest as typed. For notes, reasons and messages. */
export const sentence = (v: string) => v.replace(/(^\s*|[.!?]\s+|\n\s*)(\p{Ll})/gu, (_, before: string, c: string) => before + c.toUpperCase());
