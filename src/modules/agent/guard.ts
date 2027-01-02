import { z } from "zod";
import { phoneDigitsIn } from "@/modules/agent/customer-numbers";
import { minutesOf, wallClock, type Closure, type OpeningHours } from "@/modules/agent/hours";
import type { KnowledgeItemView } from "@/modules/agent/knowledge";

// The checks a model reply must pass before a customer sees it. Pure functions, no database.
//
// The number guard: every number in the reply must already appear in what the model was given — the
// catalog (in equivalent forms), the customer's or staff's messages, or the current time. This catches
// invented prices and times whatever caused them, without rejecting natural, correct replies.

const nullable = <T extends z.ZodType>(schema: T) => schema.nullish().transform((v) => v ?? undefined);

/**
 * The reply the model must return. Optional fields may arrive as null (strict JSON-schema output makes
 * every field required), and are then dropped.
 */
export const agentReplySchema = z.object({
  outcome: z.enum(["ANSWERED", "UNKNOWN", "HANDOFF"]),
  reply: z.string().trim().min(1).max(1000),
  sourceIds: z.array(z.string().min(1).max(64)).max(50),
  question: nullable(z.string().trim().max(300)).transform((q) => q || undefined), // some replies say "" for none
  handoffReason: nullable(z.enum(["CUSTOMER_REQUEST", "MEDICAL", "COMPLAINT"])),
});

export type AgentReply = {
  outcome: "ANSWERED" | "UNKNOWN" | "HANDOFF";
  reply: string;
  sourceIds: string[];
  question?: string;
  handoffReason?: "CUSTOMER_REQUEST" | "MEDICAL" | "COMPLAINT";
};

export type CheckResult =
  | { ok: true; reply: AgentReply }
  | { ok: false; outcome: "FAILED" }
  | { ok: false; outcome: "GUARD_BLOCKED"; blockedNumber: string };

const stripLeadingZeros = (digits: string) => digits.replace(/^0+(?=\d)/, "");

/** One number token in its canonical form: "09:00" → "9:00", "800.00" → "800", "12.50" → "12.5", "007" → "7". */
function canonical(token: string): string {
  if (token.includes(":")) {
    const [hour, minute] = token.split(":");
    return `${stripLeadingZeros(hour)}:${minute}`;
  }
  if (token.includes(".")) {
    const [whole, fraction] = token.split(".");
    const trimmed = fraction.replace(/0+$/, "");
    return trimmed ? `${stripLeadingZeros(whole)}.${trimmed}` : stripLeadingZeros(whole);
  }
  return stripLeadingZeros(token);
}

/**
 * Every number in `text`, canonical: Arabic-Indic and Persian digits as ASCII, "٫" as ".", thousands
 * separators (",", "٬" or "." before a group of exactly 3 digits) removed, times kept as "H:MM".
 */
export function numbersIn(text: string): string[] {
  return (asciiDigits(text).match(/\d+(?:[.:]\d+)?/g) ?? []).map(canonical);
}

/** "45.000", "1.250.000": thousands as written in Turkey. A price never has three decimals. */
const DOT_THOUSANDS = /(?<![\d.,٬])[1-9]\d{0,2}(?:\.\d{3})+(?!\d)/g;

function asciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(DOT_THOUSANDS, (n) => n.replaceAll(".", "")) // before "٫", which is always a decimal point
    .replace(/٫/g, ".")
    .replace(/(\d)[,٬](?=\d{3}(?!\d))/g, "$1");
}

// A currency word right before or after a number makes it a price: "800 ريال", "SAR 1,500", "٣٠٠ ر.س", "800﷼",
// "$250", "250 يورو", "250 TL". Riyal, dollar, euro and lira: what businesses in Saudi Arabia and Turkey quote.
const CURRENCY = String.raw`(?:ريال|ر\.?\s?س|دولار|يورو|لير[ةه]|ليرات|[﷼$€₺]|\b(?:SAR|SR|riyals?|rials?|USD|dollars?|EUR|euros?|TRY|TL|liras?)\b)`;
const NUMBER = String.raw`\d+(?:[.:]\d+)?`;
const PRICE_AFTER = new RegExp(String.raw`(${NUMBER})\s*${CURRENCY}`, "giu");
const PRICE_BEFORE = new RegExp(String.raw`${CURRENCY}\s*(${NUMBER})`, "giu");

/** "try 2 sessions": the English verb, not the lira's code, which is always written "TRY". */
const isVerbTry = (match: string) => /\btry\b/i.test(match) && !/\bTRY\b/.test(match);

/** Numbers written as prices (next to a currency word), canonical, in reading order. */
export function pricedNumbersIn(text: string): string[] {
  const ascii = asciiDigits(text);
  const found: Array<{ at: number; n: string }> = [];
  for (const m of ascii.matchAll(PRICE_AFTER)) if (!isVerbTry(m[0])) found.push({ at: m.index, n: m[1] });
  for (const m of ascii.matchAll(PRICE_BEFORE)) if (!isVerbTry(m[0])) found.push({ at: m.index + m[0].length - m[1].length, n: m[1] });
  const seen = new Set<number>();
  return found
    .sort((a, b) => a.at - b.at)
    .filter((f) => !seen.has(f.at) && seen.add(f.at))
    .map((f) => canonical(f.n));
}

/**
 * The numbers a price may use: the catalog (items and business description) and what staff wrote. Not
 * the customer's numbers or the clock: otherwise "سمعت التبييض بـ 300، صح؟" → "إيه، بـ 300 ريال" passes.
 */
export function priceNumbers(input: { items: KnowledgeItemView[]; businessDescription: string; staffTexts: string[] }): Set<string> {
  const set = new Set<string>();
  const addText = (text: string | null | undefined) => {
    if (text) for (const n of numbersIn(text)) set.add(n);
  };
  for (const item of input.items) {
    addText(item.title);
    addText(item.body);
    addText(item.price?.amount);
  }
  addText(input.businessDescription);
  for (const text of input.staffTexts) addText(text);
  return set;
}

// Numbers written as words ("بخمسمية", "five hundred") cannot be checked against the catalog, so a reply
// containing one is blocked. Only 20 and above are listed: small number words ("ساعتين", "two") are
// everyday language and an invented price is almost never that small. The prompt asks for digits.
const AR_UNITS = ["ثلاث", "ثلث", "اربع", "خمس", "ست", "سبع", "ثمان", "ثمن", "تسع"];
const AR_HUNDRED = ["ميه", "مئه", "مائه", "ميت"];
const AR_NUMBER_WORDS = new Set([
  "ميه", "مئه", "مائه", // bare "ميت" is left out: it also means "dead"
  "ميتين", "مئتين", "مائتين", "متين",
  ...AR_UNITS.flatMap((u) => AR_HUNDRED.map((h) => u + h)),
  "الف", "الاف", "الفين", "الفان", "مليون", "ملايين", "مليونين", "مليار",
  ...["عشر", "ثلاث", "ثلث", "اربع", "خمس", "ست", "سبع", "ثمان", "ثمن", "تسع"].flatMap((t) => [`${t}ين`, `${t}ون`]),
]);
const EN_NUMBER_WORDS = new Set([
  "hundred", "hundreds", "thousand", "thousands", "million", "millions", "billion", "billions",
  "twenty", "thirty", "forty", "fourty", "fifty", "sixty", "seventy", "eighty", "ninety",
]);

/** Alef/hamza forms as bare alef, alef maqsura as ya, ta marbuta as ha: one spelling per word. */
const normalizeArabic = (word: string) => word.replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ـ/g, "");

/**
 * The word without its attached prefixes: و/ف, then ب, then ال ("وبالألف" → "الف" → found). ك and ل are
 * not stripped: "كمية" (quantity) would become "مية" (hundred), and prices are not written with them.
 */
function arabicCandidates(word: string): string[] {
  const out = new Set([word]);
  for (const w of [...out]) if (/^[وف]/.test(w) && w.length > 3) out.add(w.slice(1));
  for (const w of [...out]) if (w.startsWith("ب") && w.length > 3) out.add(w.slice(1));
  for (const w of [...out]) if (w.startsWith("ال") && w.length > 4) out.add(w.slice(2));
  return [...out];
}

/** "ألف سلامة", "ألف مبروك", "بألف خير": a wish, not a thousand. The two words must stand directly next to each other. */
const THOUSAND_WISHES = /(?<![\p{L}\p{M}])[وب]?(?:[أا]لف\s+)+(?:سلام[ةه]|مبروك|مبارك|شكر|تحي[ةه]|خير)(?![\p{L}])/gu;

/** Number words in `text` (Arabic and English, 20 and above), as written. */
export function numberWordsIn(text: string): string[] {
  const words = text.replace(THOUSAND_WISHES, " ").split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  return words.filter((word) => {
    if (/^[a-z]+$/i.test(word)) return EN_NUMBER_WORDS.has(word.toLowerCase());
    return arabicCandidates(normalizeArabic(word)).some((w) => AR_NUMBER_WORDS.has(w));
  });
}

/** A clock time in the forms people write it: 24 h and 12 h, with and without minutes. */
function addTime(set: Set<string>, hour: number, minute: number): void {
  const mm = String(minute).padStart(2, "0");
  const hour12 = hour % 12 || 12;
  for (const h of [hour, hour12]) {
    set.add(String(h));
    set.add(`${h}:${mm}`);
  }
  if (minute !== 0) set.add(String(minute));
}

/** The numbers a reply may contain (see the file comment). */
export function allowedNumbers(input: {
  items: KnowledgeItemView[];
  businessDescription: string;
  openingHours: OpeningHours;
  /** Holidays shown to the model: their dates (day, month, year) and the numbers in names and notes. */
  closures: Closure[];
  timeZone: string;
  now: Date;
  customerTexts: string[];
  staffTexts: string[];
}): Set<string> {
  const set = new Set<string>();
  const addText = (text: string | null | undefined) => {
    if (text) for (const n of numbersIn(text)) set.add(n);
  };

  for (const item of input.items) {
    addText(item.title);
    addText(item.body);
    addText(item.price?.amount);
  }
  addText(input.businessDescription);
  for (const text of [...input.customerTexts, ...input.staffTexts]) addText(text);
  // A bare hour the customer typed ("الساعة 11") may be read back as "11:00" (acceptance A-2).
  for (const text of input.customerTexts) {
    for (const n of numbersIn(text)) if (/^\d+$/.test(n) && Number(n) >= 1 && Number(n) <= 24) set.add(`${n}:00`);
  }
  // A phone the customer typed, however spaced, may be read back whole ("0501234567"; spec §10).
  for (const digits of phoneDigitsIn(input.customerTexts)) set.add(canonical(digits));
  for (const closure of input.closures) {
    addText(closure.name);
    addText(closure.note);
    for (const date of [closure.startDate, closure.endDate]) {
      for (const part of date.split("-")) set.add(String(Number(part)));
    }
  }

  for (const periods of Object.values(input.openingHours)) {
    for (const { open, close } of periods) {
      for (const time of [open, close]) addTime(set, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
    }
  }

  const clock = wallClock(input.timeZone, input.now);
  addTime(set, clock.hour, clock.minute);
  for (const n of [clock.date, clock.month, clock.year]) set.add(String(n));

  // "Two hours until we close": whole hours from now to each of today's opening/closing times still ahead.
  const nowMinutes = clock.hour * 60 + clock.minute;
  for (const { open, close } of input.openingHours[clock.day]) {
    for (const time of [open, close]) {
      const ahead = minutesOf(time) - nowMinutes;
      if (ahead <= 0) continue;
      for (const hours of [Math.floor(ahead / 60), Math.ceil(ahead / 60)]) if (hours > 0) set.add(String(hours));
    }
  }
  return set;
}

/**
 * Numbers heard only in voice-note transcripts (Part 3d): those in `transcriptTexts` that `allowed` (the
 * catalog, hours, time, typed customer and staff messages) does not already contain. They may be repeated,
 * but only as a question — a transcript can mishear a number (see checkReply).
 */
export function transcriptOnlyNumbers(transcriptTexts: string[], allowed: Set<string>): Set<string> {
  const set = new Set<string>();
  for (const text of transcriptTexts) for (const n of numbersIn(text)) if (!allowed.has(n)) set.add(n);
  return set;
}

/** A question mark, Arabic or Latin. */
const QUESTION = /[؟?]/;

/** Sentences, each keeping its end mark: split after "!", "?", "؟", a new line, or a "." not inside a number. */
const sentencesOf = (text: string) => text.split(/(?<=[!?؟\n])|(?<=\.)(?!\d)/);

/** The first transcript-only number in a sentence that is not asked back as a question (none → undefined). */
function unaskedTranscriptNumber(text: string, transcriptOnly: Set<string> | undefined): string | undefined {
  if (!transcriptOnly?.size) return undefined;
  for (const sentence of sentencesOf(text)) {
    if (QUESTION.test(sentence)) continue;
    const found = numbersIn(sentence).find((n) => transcriptOnly.has(n));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The parts of the prompt's data block that have no id (dataBlock in prompt.ts; agent-prompt.test.ts compares them). */
const DATA_FIELDS = new Set(["business", "description", "timeZone", "now", "openNow", "openingHours", "closures", "customer"]);

/** Some models name such a part as their source ("openingHours", "business.openingHours"): true, but not an item to show. */
const isDataField = (id: string): boolean => DATA_FIELDS.has(id.split(".")[0]);

/**
 * Validates a model reply: shape (else FAILED), sourceIds limited to the items sent in this prompt (else
 * FAILED), every number in the reply text allowed, every price from the catalog or staff, and no number
 * written as a word (else GUARD_BLOCKED with the first offender).
 * The number check applies to every outcome, UNKNOWN and HANDOFF included.
 * `transcriptOnly` (numbers only heard in a voice note): allowed only in a sentence that asks them back as a
 * question ("رقمك 0501234567، صح؟" — the "؟"/"?" in the same sentence); otherwise GUARD_BLOCKED (owner decision 2026-12-09, enforced in code).
 */
export function checkReply(
  raw: unknown,
  ctx: { allowed: Set<string>; prices: Set<string>; activeIds: Set<string>; transcriptOnly?: Set<string> },
): CheckResult {
  const parsed = agentReplySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, outcome: "FAILED" };
  const reply = parsed.data as AgentReply;
  reply.sourceIds = reply.sourceIds.filter((id) => ctx.activeIds.has(id) || !isDataField(id));
  if (!reply.sourceIds.every((id) => ctx.activeIds.has(id))) return { ok: false, outcome: "FAILED" };

  const blocked =
    numbersIn(reply.reply).find((n) => !ctx.allowed.has(n)) ??
    pricedNumbersIn(reply.reply).find((n) => !ctx.prices.has(n)) ??
    numberWordsIn(reply.reply)[0] ??
    unaskedTranscriptNumber(reply.reply, ctx.transcriptOnly);
  if (blocked !== undefined) return { ok: false, outcome: "GUARD_BLOCKED", blockedNumber: blocked };

  const clean: AgentReply = { outcome: reply.outcome, reply: reply.reply, sourceIds: reply.sourceIds };
  if (reply.question !== undefined) clean.question = reply.question;
  if (reply.handoffReason !== undefined) clean.handoffReason = reply.handoffReason;
  return { ok: true, reply: clean };
}
