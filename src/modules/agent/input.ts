// Pure helpers for the catalog screens (safe to import in client components: no database, no env).

/** The FAQ title limit (knowledge.ts validates 1–200). */
export const FAQ_TITLE_MAX = 200;

/**
 * A price as typed by the owner → the ASCII decimal the catalog module accepts, "" for no price, or null
 * when it is ambiguous. Arabic-Indic and Persian digits become ASCII and "٫" a decimal point. A comma,
 * "٬" or space is a thousands separator only before exactly three digits ("1,500" → "1500"); anywhere
 * else ("99,5", "1,50") the input is rejected rather than guessed, so a price is never silently off by 10×.
 * The module still checks the final format (up to 8 digits and 2 decimals).
 */
export function normalizePriceInput(value: string): string | null {
  const ascii = value
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/(\d)[,٬\s](?=\d{3}(?!\d))/g, "$1");
  return /[,٬\s]/.test(ascii) ? null : ascii;
}

/** An unanswered question as an FAQ title: cut to the title limit by code point (never mid-emoji). */
export function faqTitleFrom(question: string): string {
  return Array.from(question).slice(0, FAQ_TITLE_MAX).join("");
}
