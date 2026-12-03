// Text folding for matching, shared by the server search (normalize.ts) and browser code (the saved-replies
// picker). No dependencies, so a client component can import it without the phone-number library.

/** Arabic-Indic (٠-٩) and Extended/Persian (۰-۹) digits → ASCII, so "٠٥٥…" is the same number as "055…". */
export function asciiDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** Folds text for matching: lowercase, ASCII digits, no Arabic diacritics or tatweel, unified alef/ta marbuta/ya, single spaces. */
export function foldText(value: string): string {
  return asciiDigits(value)
    .toLowerCase()
    .replace(/[ً-ْٰ]/g, "") // tashkeel
    .replace(/ـ/g, "") // tatweel (stretching only)
    .replace(/[آأإٱ]/g, "ا") // آ أ إ ٱ → ا
    .replace(/ة/g, "ه") // ة → ه
    .replace(/ى/g, "ي") // ى → ي
    .replace(/\s+/g, " ")
    .trim();
}
