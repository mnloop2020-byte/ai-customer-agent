import { describe, expect, test } from "vitest";
import { appointmentLine, closedText, customerLocale, formatWhen, windowExpiresFirst, type ClosedKind } from "@/modules/agent/closed";
import { EMPTY_HOURS, type Closure, type Schedule } from "@/modules/agent/hours";

// Riyadh (UTC+3). 2026-12-17 is a Thursday. Open sun–thu 09:00–19:00 and sat 09:00–13:00; Friday closed.
const at = (local: string) => new Date(`${local}:00+03:00`);
const DAY = { open: "09:00", close: "19:00" };
const SCHEDULE: Schedule = {
  openingHours: { ...EMPTY_HOURS, sun: [DAY], mon: [DAY], tue: [DAY], wed: [DAY], thu: [DAY], sat: [{ open: "09:00", close: "13:00" }] },
  alwaysOpen: false,
  closures: [],
  timeZone: "Asia/Riyadh",
};
const NOW = at("2026-12-17T23:00"); // Thursday night → next opening Saturday 09:00
const NEXT = at("2026-12-19T09:00");
const OPEN_WINDOW = at("2026-12-19T12:00"); // WhatsApp window still open 3 h after opening
const CLOSING_WINDOW = at("2026-12-18T23:00"); // closes before the team is back

const SAT_AR = "يوم السبت الساعة 9:00 صباحاً";
const SAT_EN = "on Saturday at 9:00 AM";
const EMERGENCY_AR = "إذا كانت حالة طارئة، فتوجّه إلى أقرب طوارئ فوراً.";
const EMERGENCY_EN = "If this is an emergency, go to the nearest emergency room right away.";

function text(kind: ClosedKind, over: Partial<Parameters<typeof closedText>[0]> = {}) {
  return closedText({
    kind,
    schedule: SCHEDULE,
    now: NOW,
    locale: "ar",
    clinic: false,
    windowEndsAt: null,
    noticeActive: false,
    ...over,
  })?.text;
}

describe("closedText: every kind, Web Chat and WhatsApp", () => {
  const AR: Record<ClosedKind, { normal: string; expired: string }> = {
    handoff: {
      normal: `وصل طلبك وسجّلناه للفريق. انتهى دوامنا الآن، وسيرد عليك أحد أعضاء الفريق ${SAT_AR}.`,
      expired: `انتهى دوامنا الآن. من فضلك راسلنا ${SAT_AR} وسيخدمك الفريق.`,
    },
    medical: {
      normal: `سجّلنا طلبك، وسيرد عليك أحد أعضاء الفريق ${SAT_AR}. ${EMERGENCY_AR}`,
      expired: `انتهى دوامنا الآن. من فضلك راسلنا ${SAT_AR} وسيخدمك الفريق. ${EMERGENCY_AR}`,
    },
    complaint: {
      normal: `نعتذر لك عمّا حدث، وسجّلنا ملاحظتك للفريق. سيرد عليك أحد أعضاء الفريق ${SAT_AR}.`,
      expired: `نعتذر لك عمّا حدث. انتهى دوامنا الآن. من فضلك راسلنا ${SAT_AR} وسيخدمك الفريق.`,
    },
    unknown: {
      normal: `سجّلت سؤالك للفريق، وسيردون عليك ${SAT_AR}. وإذا كان لديك سؤال آخر فتفضل.`,
      expired: `ليس لدي جواب لهذا السؤال الآن. من فضلك راسلنا ${SAT_AR} وسنخدمك.`,
    },
    ack: {
      normal: `وصلت رسالتك، وسيرد عليك الفريق ${SAT_AR}.`,
      expired: `وصلت رسالتك. انتهى دوامنا الآن، من فضلك راسلنا ${SAT_AR} وسيخدمك الفريق.`,
    },
  };

  for (const kind of Object.keys(AR) as ClosedKind[]) {
    test(`${kind}: web, WhatsApp with time left, WhatsApp expiring`, () => {
      expect(text(kind)).toBe(AR[kind].normal);
      expect(text(kind, { windowEndsAt: OPEN_WINDOW })).toBe(AR[kind].normal);
      expect(text(kind, { windowEndsAt: CLOSING_WINDOW })).toBe(AR[kind].expired);
    });
  }

  test("expired when the team would have under an hour: opening + 60 min > window end", () => {
    expect(text("ack", { windowEndsAt: at("2026-12-19T10:00") })).toBe(AR.ack.normal); // exactly an hour
    expect(text("ack", { windowEndsAt: at("2026-12-19T09:59") })).toBe(AR.ack.expired);
  });

  test("English", () => {
    expect(text("handoff", { locale: "en" })).toBe(
      `We've received your request and passed it to the team. We're closed now; someone from the team will reply ${SAT_EN}.`,
    );
    expect(text("unknown", { locale: "en", windowEndsAt: CLOSING_WINDOW })).toBe(
      `I don't have an answer to this question right now. Please message us ${SAT_EN} and we'll help you.`,
    );
    expect(text("medical", { locale: "en" })).toBe(
      `We've recorded your request; someone from the team will reply ${SAT_EN}. ${EMERGENCY_EN}`,
    );
  });
});

describe("closedText: once per closed stretch", () => {
  test("unknown again: a short line with no time (normal and expired)", () => {
    expect(text("unknown", { noticeActive: true })).toBe("سجّلت هذا السؤال للفريق أيضاً.");
    expect(text("unknown", { noticeActive: true, windowEndsAt: CLOSING_WINDOW })).toBe("ليس لدي جواب لهذا السؤال الآن.");
  });

  test("ack while a notice is active → null (nothing is sent)", () => {
    expect(closedText({ kind: "ack", schedule: SCHEDULE, now: NOW, locale: "ar", clinic: false, windowEndsAt: null, noticeActive: true })).toBeNull();
  });

  test("handoff kinds are always the full text", () => {
    expect(text("handoff", { noticeActive: true })).toContain(SAT_AR);
  });

  test("noticeUntil = next opening, or now + 24 h when there is none", () => {
    expect(closedText({ kind: "ack", schedule: SCHEDULE, now: NOW, locale: "ar", clinic: false, windowEndsAt: null, noticeActive: false })?.noticeUntil).toEqual(NEXT);
    const never: Schedule = { ...SCHEDULE, openingHours: EMPTY_HOURS, alwaysOpen: true, closures: [
      { name: "a", startDate: "2026-12-17", endDate: "2027-01-16", note: null },
      { name: "b", startDate: "2027-01-17", endDate: "2027-02-16", note: null },
    ] };
    const result = closedText({ kind: "handoff", schedule: never, now: NOW, locale: "ar", clinic: false, windowEndsAt: null, noticeActive: false })!;
    expect(result.noticeUntil).toEqual(new Date(NOW.getTime() + 24 * 3600_000));
    expect(result.text).toContain("وسيرد عليك أحد أعضاء الفريق عند عودتنا.");
  });
});

describe("closedText: holiday line and clinic emergency line", () => {
  const eid: Closure = { name: "إجازة عيد الفطر", startDate: "2026-12-18", endDate: "2026-12-20", note: "كل عام وأنتم بخير 🌙" };

  test("a holiday starting tomorrow comes first, with its note; the time is after it", () => {
    const s = { ...SCHEDULE, closures: [eid] };
    expect(text("handoff", { schedule: s })).toBe(
      "نحن في إجازة عيد الفطر من 18 ديسمبر إلى 20 ديسمبر. كل عام وأنتم بخير 🌙 " +
        "وصل طلبك وسجّلناه للفريق. انتهى دوامنا الآن، وسيرد عليك أحد أعضاء الفريق يوم الاثنين الساعة 9:00 صباحاً.",
    );
    expect(text("unknown", { schedule: s, noticeActive: true })).toBe("سجّلت هذا السؤال للفريق أيضاً.");
    expect(text("ack", { schedule: s, locale: "en" })).toBe(
      "We're closed for إجازة عيد الفطر from December 18 to December 20. كل عام وأنتم بخير 🌙 We got your message; the team will reply on Monday at 9:00 AM.",
    );
  });

  test("a one-day holiday names the day once; a note ending in a letter gets a full stop", () => {
    const day: Closure = { name: "عيد الأضحى", startDate: "2026-12-18", endDate: "2026-12-18", note: "عيد سعيد" };
    expect(text("ack", { schedule: { ...SCHEDULE, closures: [day] } })).toBe(
      "نحن في عيد الأضحى يوم 18 ديسمبر. عيد سعيد. وصلت رسالتك، وسيرد عليك الفريق يوم السبت الساعة 9:00 صباحاً.",
    );
    expect(text("ack", { schedule: { ...SCHEDULE, closures: [{ ...day, name: "Eid", note: "Happy Eid!" }] }, locale: "en" })).toBe(
      "We're closed for Eid on December 18. Happy Eid! We got your message; the team will reply on Saturday at 9:00 AM.",
    );
  });

  test("a holiday after the next opening is not mentioned", () => {
    const later: Closure = { name: "اليوم الوطني", startDate: "2026-12-23", endDate: "2026-12-23", note: null };
    expect(text("ack", { schedule: { ...SCHEDULE, closures: [later] } })).toBe(`وصلت رسالتك، وسيرد عليك الفريق ${SAT_AR}.`);
  });

  test("clinic: every closed text ends with the emergency line, the short ones too", () => {
    for (const kind of ["handoff", "complaint", "unknown", "ack"] as const) {
      expect(text(kind, { clinic: true })).toMatch(new RegExp(`${EMERGENCY_AR}$`));
    }
    expect(text("unknown", { clinic: true, noticeActive: true })).toBe(`سجّلت هذا السؤال للفريق أيضاً. ${EMERGENCY_AR}`);
    // Never twice for medical.
    expect(text("medical", { clinic: true })!.split(EMERGENCY_AR)).toHaveLength(2);
  });
});

describe("formatWhen", () => {
  const f = (instant: Date, now: Date, locale: "ar" | "en" = "ar") => formatWhen(instant, now, "Asia/Riyadh", locale);

  test("today / tomorrow / weekday within 6 days / date further away", () => {
    expect(f(at("2026-12-17T16:00"), at("2026-12-17T14:00"))).toBe("اليوم الساعة 4:00 مساءً");
    expect(f(at("2026-12-18T09:30"), NOW)).toBe("غداً الساعة 9:30 صباحاً");
    expect(f(NEXT, NOW)).toBe(SAT_AR);
    expect(f(at("2026-12-23T09:00"), NOW)).toBe("يوم الأربعاء الساعة 9:00 صباحاً"); // 6 days
    expect(f(at("2026-12-24T09:00"), NOW)).toBe("يوم 24 ديسمبر الساعة 9:00 صباحاً"); // 7 days
    expect(f(at("2027-04-03T00:00"), NOW)).toBe("يوم 3 أبريل الساعة 12:00 صباحاً");
    expect(f(at("2026-12-17T12:15"), at("2026-12-17T08:00"))).toBe("اليوم الساعة 12:15 مساءً");
  });

  test("English", () => {
    expect(f(NEXT, NOW, "en")).toBe("on Saturday at 9:00 AM");
    expect(f(at("2026-12-18T21:05"), NOW, "en")).toBe("tomorrow at 9:05 PM");
    expect(f(at("2027-04-03T09:00"), NOW, "en")).toBe("on April 3 at 9:00 AM");
  });

  test("local dates of the workspace: 23:50 Thursday in Riyadh is 20:50 UTC", () => {
    expect(formatWhen(NEXT, new Date("2026-12-17T20:50:00Z"), "Asia/Riyadh", "ar")).toBe(SAT_AR);
  });

  test("never Hijri months, never Arabic-Indic digits", () => {
    const all = [at("2026-12-17T16:00"), NEXT, at("2027-04-03T09:00"), at("2027-09-10T17:45")].map((x) => f(x, NOW));
    for (const s of all) {
      expect(s).not.toMatch(/[٠-٩۰-۹]/);
      expect(s).not.toMatch(/رمضان|شوال|محرم|رجب|شعبان|صفر|ذو/);
    }
  });
});

describe("customerLocale", () => {
  test("any Arabic letter → ar; Latin only → en; else the fallback", () => {
    expect(customerLocale("I want to talk to someone", "ar")).toBe("en");
    expect(customerLocale("ابغى اكلم موظف", "en")).toBe("ar");
    expect(customerLocale("hi مرحبا", "en")).toBe("ar");
    expect(customerLocale("😀 123", "ar")).toBe("ar");
    expect(customerLocale("", "ar")).toBe("ar");
  });
});

describe("appointmentLine: the code-written confirmation line", () => {
  const line = (over: Partial<Parameters<typeof appointmentLine>[0]> = {}) =>
    appointmentLine({ schedule: SCHEDULE, now: NOW, locale: "ar", windowEndsAt: null, ...over });

  test("open now → the open line, never expired", () => {
    const open = at("2026-12-17T11:00");
    expect(line({ now: open })).toEqual({ text: "وسيتواصل معك الفريق لتأكيد الموعد.", windowExpired: false });
    expect(line({ now: open, windowEndsAt: at("2026-12-17T11:30") })).toEqual({ text: "وسيتواصل معك الفريق لتأكيد الموعد.", windowExpired: false });
  });

  test("closed: Saturday 23:00, opening Sunday 09:00 → tomorrow", () => {
    expect(line({ now: at("2026-12-19T23:00") })).toEqual({
      text: "وسيتواصل معك الفريق لتأكيد الموعد غداً الساعة 9:00 صباحاً.",
      windowExpired: false,
    });
  });

  test("the last 30 minutes before closing count as closed", () => {
    expect(line({ now: at("2026-12-17T18:45") }).text).toBe(`وسيتواصل معك الفريق لتأكيد الموعد ${SAT_AR}.`);
    expect(line({ now: at("2026-12-17T18:15") }).text).toBe("وسيتواصل معك الفريق لتأكيد الموعد.");
  });

  test("WhatsApp window closing before next opening + 1 h → expired", () => {
    expect(line({ windowEndsAt: CLOSING_WINDOW })).toEqual({ text: `إذا لم يصلك تأكيد، فراسلنا ${SAT_AR}.`, windowExpired: true });
    expect(line({ windowEndsAt: at("2026-12-19T09:59") }).windowExpired).toBe(true);
    expect(line({ windowEndsAt: at("2026-12-19T10:00") })).toEqual({ text: `وسيتواصل معك الفريق لتأكيد الموعد ${SAT_AR}.`, windowExpired: false });
  });

  test("Web Chat (no window) is never expired", () => {
    expect(line({ windowEndsAt: null }).windowExpired).toBe(false);
  });

  test("English", () => {
    expect(line({ locale: "en", now: at("2026-12-17T11:00") }).text).toBe("The team will contact you to confirm.");
    expect(line({ locale: "en" }).text).toBe(`The team will contact you ${SAT_EN} to confirm.`);
    expect(line({ locale: "en", windowEndsAt: CLOSING_WINDOW }).text).toBe(`If you don't get a confirmation, message us ${SAT_EN}.`);
  });
});

describe("windowExpiresFirst", () => {
  test("Web Chat never; no next opening on WhatsApp → expired; else opening + 1 h > window end", () => {
    expect(windowExpiresFirst(NEXT, null)).toBe(false);
    expect(windowExpiresFirst(null, null)).toBe(false);
    expect(windowExpiresFirst(null, OPEN_WINDOW)).toBe(true);
    expect(windowExpiresFirst(NEXT, at("2026-12-19T10:00"))).toBe(false);
    expect(windowExpiresFirst(NEXT, at("2026-12-19T09:59"))).toBe(true);
  });
});
