import { describe, expect, test } from "vitest";
import { agentReplySchema, allowedNumbers, checkReply, numbersIn, priceNumbers, pricedNumbersIn, transcriptOnlyNumbers } from "@/modules/agent/guard";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import type { KnowledgeItemView } from "@/modules/agent/knowledge";

function service(id: string, title: string, amount: string): KnowledgeItemView {
  return { id, kind: "SERVICE", title, body: null, price: { amount, currency: "SAR", from: false }, status: "ACTIVE", updatedAt: new Date(0) };
}

const items = [service("i1", "تبييض", "800"), service("i2", "تنظيف", "1500")];
const hours = { ...EMPTY_HOURS, mon: [{ open: "09:00", close: "21:00" }] };
const now = new Date("2026-11-30T16:00:00Z"); // 19:00 in Riyadh, Monday 30 Nov 2026

function allowed(customerTexts: string[] = [], staffTexts: string[] = []) {
  return allowedNumbers({ items, businessDescription: "", openingHours: hours, closures: [], timeZone: "Asia/Riyadh", now, customerTexts, staffTexts });
}

const prices = (staffTexts: string[] = []) => priceNumbers({ items, businessDescription: "", staffTexts });
const ctx = (customerTexts: string[] = []) => ({ allowed: allowed(customerTexts), prices: prices(), activeIds: new Set(["i1", "i2"]) });
const reply = (text: string, extra: Record<string, unknown> = {}) => ({ outcome: "ANSWERED", reply: text, sourceIds: ["i1"], ...extra });

describe("numbersIn", () => {
  test("reads ASCII, Arabic-Indic and Persian digits", () => {
    expect(numbersIn("800 و ٨٠٠ و ۸۰۰")).toEqual(["800", "800", "800"]);
  });

  test("drops thousands separators and trailing decimal zeros", () => {
    expect(numbersIn("1,500 و ١٬٥٠٠ و 800.00 و 12.50 و ١٢٫٥")).toEqual(["1500", "1500", "800", "12.5", "12.5"]);
  });

  test("a dot before groups of exactly three digits is a thousands separator, as prices are written in Turkey", () => {
    expect(numbersIn("45.000 و ٤٥.٠٠٠ و 1.250.000 و 1.250.")).toEqual(["45000", "45000", "1250000", "1250"]);
  });

  test("other dots stay decimal points", () => {
    expect(numbersIn("1.25 و 0.125 و 1,250.500 و ١٢٫٥٠٠ و 1.2500 و 1234.500")).toEqual(["1.25", "0.125", "1250.5", "12.5", "1.25", "1234.5"]);
  });

  test("keeps times together and drops a leading zero of the hour", () => {
    expect(numbersIn("من 09:00 إلى 21:30")).toEqual(["9:00", "21:30"]);
  });

  test("a list marker is just a number; text without digits gives nothing", () => {
    expect(numbersIn("1. تبييض")).toEqual(["1"]);
    expect(numbersIn("بدون أرقام")).toEqual([]);
  });
});

describe("checkReply: prices written the Turkish way", () => {
  const check = (item: KnowledgeItemView, text: string) =>
    checkReply({ outcome: "ANSWERED", reply: text, sourceIds: [] }, {
      allowed: allowedNumbers({
        items: [item], businessDescription: "", openingHours: EMPTY_HOURS, closures: [], timeZone: "Europe/Istanbul",
        now: new Date("2027-01-12T08:00:00Z"), customerTexts: [], staffTexts: [],
      }),
      prices: priceNumbers({ items: [item], businessDescription: "", staffTexts: [] }),
      activeIds: new Set([item.id]),
    }).ok;
  const inText: KnowledgeItemView = { ...service("r", "شقة", "1"), price: null, body: "الإيجار 45.000 ليرة" };

  test("the right price passes however it is written, and one a thousand times smaller is blocked", () => {
    for (const item of [inText, service("r", "شقة", "45000")]) {
      for (const text of ["45.000 ليرة", "45,000 ليرة", "45000 TL"]) expect(check(item, text), text).toBe(true);
      expect(check(item, "45 ليرة")).toBe(false);
    }
  });
});

describe("checkReply: number guard", () => {
  test.each([
    ["التبييض بـ 800 ريال", true],
    ["التنظيف ١٬٥٠٠ ريال", true], // Review Focus 4
    ["التنظيف 1,500 ريال", true],
    ["التبييض بـ 800.00 ريال", true],
    ["نفتح 9 الصبح ونقفل 9 بالليل", true], // 12 h form of 21:00
    ["نقفل الساعة 21:00", true],
    ["We close at 9:00 pm", true],
    ["الحين الساعة 7 المسا", true], // current time 19:00
    ["باقي ساعتين… نقفل بعد 2 ساعات", true], // 21 − 19
    ["اليوم 30 نوفمبر 2026", true],
    ["التبييض بـ 750 ريال", false],
    ["1. تبييض\n2. تنظيف", false], // Review Focus 1: list markers are not exempt
    ["خلال 24 ساعة", false],
    ["نفتح الساعة 10", false],
    // Numbers written as words are not checkable, so they are blocked (final review).
    ["التبييض بخمسمية ريال", false],
    ["Whitening is five hundred riyals", false],
    ["السعر بألف ريال", false],
    ["التنظيف بثلاثمائة", false],
    ["Fifty riyals only", false],
    // Ordinary words that look like number words stay allowed.
    ["أهمية التنظيف كل ستة أشهر", true],
    ["الفرع الرئيسي في الياسمين", true],
    ["عندنا كمية محدودة", true],
    ["لكمية أكبر تواصل معنا، وتسمية الخدمة رسمية", true],
    ["بمية ريال", false],
    ["We have hundreds of happy customers", false], // "hundreds" is a number word: blocked, safe side
  ])("%s → allowed=%s", (text, ok) => {
    const result = checkReply(reply(text), ctx());
    expect(result.ok).toBe(ok);
  });

  test("numbers the customer wrote are allowed", () => {
    expect(checkReply(reply("سعره 800 مو 650"), ctx(["هل سعره 650؟"])).ok).toBe(true);
    expect(checkReply(reply("سعره 800 مو 650"), ctx()).ok).toBe(false);
  });

  test("a bare hour the customer typed may be read back as H:00 (acceptance A-2)", () => {
    expect(checkReply(reply("موعدك الساعة 11:00، موافق؟"), ctx(["أبي الأحد الساعة 11"])).ok).toBe(true);
    expect(checkReply(reply("موعدك الساعة ١١:٠٠، موافق؟"), ctx(["الساعة ١١"])).ok).toBe(true);
    expect(checkReply(reply("موعدك الساعة 11:30"), ctx(["الساعة 11"])).ok).toBe(false); // minutes not typed
    expect(checkReply(reply("موعدك الساعة 11:00"), ctx()).ok).toBe(false); // nothing typed
    expect(checkReply(reply("الساعة 30:00"), ctx(["عندي 30 سنة"])).ok).toBe(false); // not an hour
    expect(checkReply(reply("الساعة 0:00"), ctx(["0"])).ok).toBe(false);
  });

  test("numbers staff wrote are allowed", () => {
    const withStaff = { allowed: allowed([], ["الموعد المتاح الساعة 5"]), prices: prices(), activeIds: new Set(["i1"]) };
    expect(checkReply(reply("مثل ما قال الفريق الموعد 5"), withStaff).ok).toBe(true);
  });

  test("a price (number next to a currency word) must come from the catalog or staff, not the customer or the clock", () => {
    // The customer suggests a price and the model agrees: blocked (final review).
    expect(checkReply(reply("إيه، بـ 300 ريال"), ctx(["سمعت التبييض بـ 300، صح؟"]))).toEqual({
      ok: false,
      outcome: "GUARD_BLOCKED",
      blockedNumber: "300",
    });
    expect(checkReply(reply("SAR 300"), ctx(["300?"])).ok).toBe(false);
    expect(checkReply(reply("٣٠٠ ر.س"), ctx(["٣٠٠"])).ok).toBe(false);
    expect(checkReply(reply("Whitening is 300 riyals"), ctx(["is it 300"])).ok).toBe(false);
    expect(checkReply(reply("الحشوة بـ 30 ريال"), ctx()).ok).toBe(false); // today's date is not a price
    // Catalog prices in every written form still pass.
    for (const text of ["التبييض بـ 800 ريال", "التنظيف ١٬٥٠٠ ر.س", "SAR 1,500", "800﷼", "800 SR", "800.00 riyals"]) {
      expect(checkReply(reply(text), ctx()).ok, text).toBe(true);
    }
    // A price a staff member gave may be repeated.
    const staffPrice = { allowed: allowed([], ["عرض خاص اليوم 650 ريال"]), prices: prices(["عرض خاص اليوم 650 ريال"]), activeIds: new Set(["i1"]) };
    expect(checkReply(reply("العرض 650 ريال"), staffPrice).ok).toBe(true);
    // Customer numbers without a currency word stay allowed (dates, counts, their own phone digits…).
    expect(checkReply(reply("تمام، يوم 5 الساعة 7"), ctx(["أبي يوم 5"])).ok).toBe(true);
  });

  test("pricedNumbersIn finds numbers next to a currency word, before or after", () => {
    expect(pricedNumbersIn("بـ 800 ريال أو SAR 1,500 أو ٣٠٠ ر.س، والموعد 5")).toEqual(["800", "1500", "300"]);
    expect(pricedNumbersIn("الساعة 9 والفرع 2")).toEqual([]);
  });

  // Turkey (owner, 2026-12-27): clinics and offices price in dollars, euros and lira.
  test.each([
    "إيه، بـ 300 دولار", "300 دولاراً", "$300", "300$", "US$ 300", "300 USD", "300 dollars",
    "€300", "300 يورو", "EUR 300", "300 euros",
    "300 ليرة", "300 ليره تركية", "₺300", "300 TL", "TRY 300", "300 TRY", "300 liras",
  ])("a price the customer suggested is blocked in every currency: %s", (text) => {
    expect(checkReply(reply(text), ctx(["سمعت أنه 300، صح؟"]))).toEqual({ ok: false, outcome: "GUARD_BLOCKED", blockedNumber: "300" });
  });

  test("catalog prices pass in dollars, euros and lira", () => {
    for (const text of ["التبييض 800 دولار", "$1,500", "€800", "800 TL"]) expect(checkReply(reply(text), ctx()).ok, text).toBe(true);
  });

  test("'try' the verb is not the lira's currency code", () => {
    expect(pricedNumbersIn("You can try 2 branches")).toEqual([]);
    expect(pricedNumbersIn("Try 2 sessions")).toEqual([]);
    expect(pricedNumbersIn("TRY 2")).toEqual(["2"]);
  });

  test("blockedNumber names the first offending number", () => {
    expect(checkReply(reply("بـ 800 أو 750 أو 600"), ctx())).toEqual({ ok: false, outcome: "GUARD_BLOCKED", blockedNumber: "750" });
  });

  test("the guard also applies to UNKNOWN and HANDOFF", () => {
    expect(checkReply({ outcome: "UNKNOWN", reply: "ما عندي سعر، تقريباً 300", sourceIds: [], question: "سعر الحشوة" }, ctx())).toMatchObject({
      outcome: "GUARD_BLOCKED",
    });
    expect(checkReply({ outcome: "HANDOFF", reply: "بيكلمك أحد خلال 10 دقائق", sourceIds: [], handoffReason: "CUSTOMER_REQUEST" }, ctx())).toMatchObject({
      outcome: "GUARD_BLOCKED",
    });
  });

  test("hours of other days and the business description count as catalog numbers", () => {
    const set = allowedNumbers({
      items: [],
      businessDescription: "تأسسنا عام 2010",
      openingHours: { ...EMPTY_HOURS, sat: [{ open: "16:00", close: "24:00" }] },
      closures: [],
      timeZone: "Asia/Riyadh",
      now,
      customerTexts: [],
      staffTexts: [],
    });
    for (const n of ["2010", "16", "4", "16:00", "4:00", "24", "12"]) expect(set.has(n)).toBe(true);
  });
});

describe("checkReply: shape", () => {
  test("a valid reply passes through, trimmed; null optional fields are dropped", () => {
    const result = checkReply({ outcome: "ANSWERED", reply: "  التبييض بـ 800 ريال ", sourceIds: ["i1"], question: null, handoffReason: null }, ctx());
    expect(result).toEqual({ ok: true, reply: { outcome: "ANSWERED", reply: "التبييض بـ 800 ريال", sourceIds: ["i1"] } });
  });

  test("'ألف سلامة' and the like are wishes, not a thousand; a real thousand is still blocked", () => {
    const check = (text: string) => checkReply(reply(text, { sourceIds: [] }), ctx());
    for (const text of ["ألف مبروك! سيساعدك أحد أفراد الفريق.", "الف سلامه عليك", "ألف سلامةٍ عليك", "ألف ألف مبروك", "وألف شكر لك", "ألف تحية", "وأنت بألف خير", "ألف مبارك"]) {
      expect(check(text), text).toMatchObject({ ok: true });
    }
    for (const text of ["السعر ألف ريال", "السعر ألف، مبروك عليك", "ألف سلامة، والسعر ألف ريال", "ألفين مبروك", "مئة سلامة", "ألف سلامات"]) {
      expect(check(text), text).toMatchObject({ ok: false, outcome: "GUARD_BLOCKED" });
    }
  });

  test("an invented sourceId → FAILED", () => {
    expect(checkReply(reply("التبييض بـ 800", { sourceIds: ["not-in-prompt"] }), ctx())).toEqual({ ok: false, outcome: "FAILED" });
  });

  test("a field of the data block named as a source (DeepSeek: 'openingHours') is dropped, not a failure", () => {
    for (const id of ["openingHours", "business.openingHours", "description", "closures", "customer.knownFacts"]) {
      expect(checkReply(reply("نفتح السبت", { sourceIds: [id, "i1"] }), ctx())).toMatchObject({ ok: true, reply: { sourceIds: ["i1"] } });
    }
    expect(checkReply(reply("نفتح السبت", { sourceIds: ["openingHours", "not-in-prompt"] }), ctx())).toEqual({ ok: false, outcome: "FAILED" });
  });

  test("a blank question counts as none: it must not lose a medical hand-off (DeepSeek, eval 2027-01-02)", () => {
    for (const question of ["", "  "]) {
      const raw = { outcome: "HANDOFF", reply: "سيتواصل معك الفريق الطبي.", sourceIds: [], question, handoffReason: "MEDICAL" };
      expect(checkReply(raw, ctx())).toEqual({ ok: true, reply: { outcome: "HANDOFF", reply: "سيتواصل معك الفريق الطبي.", sourceIds: [], handoffReason: "MEDICAL" } });
    }
  });

  test("missing, empty or 1001-char reply → FAILED", () => {
    expect(checkReply({ outcome: "ANSWERED", sourceIds: [] }, ctx())).toEqual({ ok: false, outcome: "FAILED" });
    expect(checkReply(reply("   "), ctx())).toEqual({ ok: false, outcome: "FAILED" });
    expect(checkReply(reply("ا".repeat(1001)), ctx())).toEqual({ ok: false, outcome: "FAILED" });
  });

  test("unknown outcome, non-object or question over 300 chars → FAILED", () => {
    expect(checkReply(reply("مرحبا", { outcome: "GUARD_BLOCKED" }), ctx()).ok).toBe(false);
    expect(checkReply("مرحبا", ctx())).toEqual({ ok: false, outcome: "FAILED" });
    expect(checkReply(null, ctx())).toEqual({ ok: false, outcome: "FAILED" });
    expect(checkReply(reply("مرحبا", { outcome: "UNKNOWN", question: "س".repeat(301) }), ctx())).toEqual({ ok: false, outcome: "FAILED" });
  });

  test("holiday dates and numbers in their names and notes are allowed (Part 4c)", () => {
    const set = allowedNumbers({
      items: [],
      businessDescription: "",
      openingHours: hours,
      closures: [{ name: "إجازة عيد الفطر", startDate: "2027-03-30", endDate: "2027-04-02", note: "نرجع يوم 3 الساعة 10" }],
      timeZone: "Asia/Riyadh",
      now,
      customerTexts: [],
      staffTexts: [],
    });
    for (const n of ["30", "3", "2027", "2", "4", "10"]) expect(set.has(n), n).toBe(true);
    expect(checkReply(reply("مغلقين من 30 مارس إلى 2 أبريل"), { ...ctx(), allowed: set })).toMatchObject({ ok: true });
  });

  test("agentReplySchema accepts COMPLAINT", () => {
    const parsed = agentReplySchema.safeParse(reply("نعتذر لك", { outcome: "HANDOFF", handoffReason: "COMPLAINT", sourceIds: [] }));
    expect(parsed.success && parsed.data.handoffReason).toBe("COMPLAINT");
  });

  test("agentReplySchema rejects an unknown handoff reason", () => {
    expect(agentReplySchema.safeParse(reply("مرحبا", { outcome: "HANDOFF", handoffReason: "BORED" })).success).toBe(false);
  });
});

describe("checkReply: numbers heard in a voice note (Part 3d)", () => {
  const voiceCtx = (transcripts: string[], typed: string[] = []) => {
    const base = allowed(typed);
    const transcriptOnly = transcriptOnlyNumbers(transcripts, base);
    return { allowed: new Set([...base, ...transcriptOnly]), prices: prices(), activeIds: new Set(["i1", "i2"]), transcriptOnly };
  };

  test("transcriptOnlyNumbers: numbers in transcripts not already allowed", () => {
    expect([...transcriptOnlyNumbers(["رقمي 0501234567 والتبييض 800"], allowed())]).toEqual(["501234567"]);
  });

  test("guard: number only in a transcript, reply with '؟' → ok; without '؟'/'?' → GUARD_BLOCKED", () => {
    const c = voiceCtx(["رقمي 0501234567"]);
    expect(checkReply(reply("رقمك 0501234567، صح؟", { sourceIds: [] }), c).ok).toBe(true);
    expect(checkReply(reply("Your number is 0501234567, right?", { sourceIds: [] }), c).ok).toBe(true);
    expect(checkReply(reply("تمام، رقمك 0501234567", { sourceIds: [] }), c)).toEqual({ ok: false, outcome: "GUARD_BLOCKED", blockedNumber: "501234567" });
  });

  test("guard: the question mark must be in the same sentence as the transcript-only number (final review)", () => {
    const c = voiceCtx(["رقمي 0503334444"]);
    const blocked = { ok: false, outcome: "GUARD_BLOCKED", blockedNumber: "503334444" };
    expect(checkReply(reply("رقمك 0503334444 تم تسجيله. هل تحتاج شيئاً آخر؟", { sourceIds: [] }), c)).toEqual(blocked);
    expect(checkReply(reply("Saved 0503334444!\nAnything else?", { sourceIds: [] }), c)).toEqual(blocked);
    expect(checkReply(reply("هل تحتاج شيئاً؟ رقمك 0503334444", { sourceIds: [] }), c)).toEqual(blocked);
    expect(checkReply(reply("شكراً لك. رقمك 0503334444، صح؟", { sourceIds: [] }), c).ok).toBe(true);
  });

  test("guard: a decimal point is not a sentence end ('12.50' stays one number)", () => {
    const c = voiceCtx(["المبلغ 12.50"]);
    expect(checkReply(reply("المبلغ 12.50، صح؟", { sourceIds: [] }), c).ok).toBe(true);
  });

  test("guard: number also in the catalog or a typed message → ok without a question mark", () => {
    const c = voiceCtx(["التبييض بـ 800 والموعد 5"], ["أبي يوم 5"]);
    expect(checkReply(reply("التبييض بـ 800 ريال، والموعد يوم 5"), c).ok).toBe(true);
  });

  test("guard: without transcripts nothing changes (no transcriptOnly set)", () => {
    expect(checkReply(reply("رقمك 0501234567؟"), ctx()).ok).toBe(false);
  });
});
