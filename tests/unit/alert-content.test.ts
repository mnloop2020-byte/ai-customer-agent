import { describe, expect, test } from "vitest";
import { NeedsHumanReason } from "@/generated/prisma/enums";
import { reasonText, type AlertReason } from "@/modules/notifications/content";

describe("alert reason texts", () => {
  test("every needs-human reason (and AWAITING_REPLY) has a text in ar and en", () => {
    const reasons = [...Object.values(NeedsHumanReason), "AWAITING_REPLY", "STILL_WAITING"] as AlertReason[];
    for (const locale of ["ar", "en"] as const) {
      for (const reason of reasons) expect(reasonText(locale, reason), `${locale}.${reason}`).toMatch(/\S/);
    }
  });

  test("COMPLAINT (Part 4c)", () => {
    expect(reasonText("ar", "COMPLAINT")).toBe("شكوى من العميل");
    expect(reasonText("en", "COMPLAINT")).toBe("a complaint");
  });
});
