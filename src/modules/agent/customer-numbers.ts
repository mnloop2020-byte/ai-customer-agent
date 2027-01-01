import { asciiDigits } from "@/modules/crm/fold";
import { nationalDigits, normalizePhone } from "@/modules/crm/normalize";

// Numbers the customer wrote or said (agent writes to the CRM). Code checks the facts the model records against
// them: a budget must be an amount the customer gave, and a call-back phone a number the customer typed.

/** A number (1,200,000 / 1.200.000 / 1.5 / 800), then optionally a multiplier word, with or without a space. */
const AMOUNT = /(\d{1,3}(?:,\d{3})+|[1-9]\d{0,2}(?:\.\d{3})+(?!\d)|\d+(?:\.\d+)?)(?:\s*(ألف|الف|آلاف|الاف|مليون|ملايين|million(?![a-z])|k(?![a-z])|m(?![a-z])))?/giu;

function multiplier(word: string | undefined): number {
  if (!word) return 1;
  const w = word.toLowerCase();
  if (w === "k" || /^(ألف|الف|آلاف|الاف)$/u.test(w)) return 1_000;
  return 1_000_000; // مليون, ملايين, million, m
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Amounts the customer wrote or said: plain numbers and number × multiplier word. Rounded to 2 decimals. */
export function customerAmounts(texts: string[]): Set<number> {
  const amounts = new Set<number>();
  for (const text of texts) {
    for (const match of asciiDigits(text).matchAll(AMOUNT)) {
      const number = match[1].replace(/,/g, "");
      // "45.000 ليرة" is 45000 (Turkish thousands), but "1.250 مليون" is one and a quarter million.
      const dotThousands = !match[2] && /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(number);
      const value = Number(dotThousands ? number.replaceAll(".", "") : number);
      if (!Number.isFinite(value)) continue;
      amounts.add(round2(value));
      if (match[2]) amounts.add(round2(value * multiplier(match[2])));
    }
  }
  return amounts;
}

/** A run of at least 7 digits that may contain spaces or dashes, with an optional leading +. */
const PHONE_RUN = /\+?\d(?:[\s-]*\d){6,}/g;

/** E.164 phones found in the texts (runs of digits/spaces/dashes, optional +), via normalizePhone. */
export function phonesIn(texts: string[], country: string): Set<string> {
  const phones = new Set<string>();
  for (const text of texts) {
    for (const match of asciiDigits(text).matchAll(PHONE_RUN)) {
      const phone = normalizePhone(match[0], country);
      if (phone) phones.add(phone);
    }
  }
  return phones;
}

/**
 * Every phone-like run the customer typed, as digits only ("٠٥٠ ١٢٣ ٤٥٦٧" → "0501234567"), and for an international
 * run also its national form ("+966 50 123 4567" → "501234567"). The reply guard allows these, so the agent can read
 * a typed number back (spec §10) however the customer spaced it.
 */
export function phoneDigitsIn(texts: string[]): string[] {
  const out: string[] = [];
  for (const text of texts) {
    for (const match of asciiDigits(text).matchAll(PHONE_RUN)) {
      const run = match[0];
      out.push(run.replace(/\D/g, ""));
      if (run.startsWith("+") || run.startsWith("00")) {
        const e164 = normalizePhone(run, "SA"); // an explicit country code wins over the default
        const national = e164 ? nationalDigits(e164) : null;
        if (national) out.push(national);
      }
    }
  }
  return out;
}
