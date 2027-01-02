import { describe, expect, test } from "vitest";
import { composeReply } from "@/modules/agent/compose";
import { promisesToCheck } from "@/modules/agent/promise";
import { buildContext, loadFixture, loadQuestions } from "../../evals/src/context";
import { answer, fakeModel } from "../helpers/agent";

describe("promisesToCheck", () => {
  test.each([
    "سعر الشقة 79000 دولار. سأراجع مع الفريق الفرق مع السعر الذي ذُكر لك.",
    "إذا كان الموظف قال لك مبلغاً مختلفاً، سأتحقق من الموضوع مع الفريق وأعود إليك بالتأكيد.",
    "الرقم غير موجود في بياناتنا، لذلك سأنقل الملاحظة للفريق ليتابع معك.",
    "ما عندي معلومة، رح أتأكد من الفريق وأرجعلك بالجواب.",
    "ما عندي رقم جاهز، فسأتحقق من الأمر وأعود إليك.",
    "سنتأكد من ذلك مع الزملاء.",
    "The flat is 79,000 USD. I'll check the other price with the team.",
    "I’m not sure — I will look into it and get back to you.",
    "Let me check with my colleagues.",
  ])("a promise: %s", (text) => expect(promisesToCheck(text)).toBe(true));

  test.each([
    "بعد اختيار العقار يشرح لك الفريق الخطوات التالية.",
    "إذا احتجت التحدث مع شخص من الفريق، أخبرني وأنا أحوّلك إليه.",
    "إذا تحب، أتحقق لك من الفريق بخصوص ذلك.",
    "أي يوم يناسبك؟ وسأنقل طلبك للفريق.", // collecting an appointment: recording it tells the team
    "التبييض 250 دولار، وفريقنا يتكلم العربية.",
    "I'll be happy to help. Our team speaks Arabic.",
    "Would you like me to check with the team?",
  ])("not a promise: %s", (text) => expect(promisesToCheck(text)).toBe(false));
});

describe("composeReply: a promised check always reaches the team", () => {
  const PROMISE = "السعر 79000 دولار. سأراجع الفرق مع الفريق.";
  const compose = (sector: "clinic" | "real-estate", reply: object, over: object = {}) => {
    const c = loadQuestions(sector).cases.find((x) => x.at === "open")!;
    return composeReply({ ...buildContext(loadFixture(sector), c), ...over }, [{ role: "customer", body: "الموظف قال 79000" }], fakeModel(() => reply), new Date("2027-01-05T09:00:00Z"));
  };

  test("ANSWERED with a promise becomes UNKNOWN, with the same text; without one it stays", async () => {
    expect(await compose("real-estate", answer(PROMISE))).toMatchObject({ outcome: "UNKNOWN", reply: PROMISE });
    expect(await compose("real-estate", answer("السعر 79000 دولار."))).toMatchObject({ outcome: "ANSWERED" });
  });

  test("not when the team already knows: an UNKNOWN reply would be held back there", async () => {
    expect(await compose("real-estate", answer(PROMISE), { teamNotified: true })).toMatchObject({ outcome: "ANSWERED" });
  });

  test("not while an appointment is read back or confirmed: its own steps tell the team", async () => {
    const reply = "تمام، سأتأكد من الموعد مع الفريق.";
    const draft = { service: "تبييض", preferredTime: "الاثنين", phone: null };
    expect(await compose("clinic", { ...answer(reply), appointmentDraft: draft, appointmentConfirmed: false })).toMatchObject({ outcome: "ANSWERED" });
    expect(await compose("clinic", { ...answer(reply), appointmentDraft: null, appointmentConfirmed: true })).toMatchObject({ outcome: "ANSWERED" });
    expect(await compose("clinic", { ...answer(reply), appointmentDraft: null, appointmentConfirmed: false })).toMatchObject({ outcome: "UNKNOWN" });
  });
});
