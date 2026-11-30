import { describe, expect, test } from "vitest";
import { messageBody, visitorName } from "@/modules/messaging/body";

describe("message body and visitor name cleaning", () => {
  test("body is trimmed, control chars removed but newlines kept", () => {
    expect(messageBody.parse("  hi\u0007\nthere\r\u0085 ")).toBe("hi\nthere");
  });

  test("bidi overrides are removed, ZWNJ is kept", () => {
    expect(visitorName.parse("‮سارة‌")).toBe("سارة‌");
    expect(messageBody.parse("⁦مرحبا⁩ ‍ok")).toBe("مرحبا ‍ok");
  });

  test("empty and 2001-char bodies are rejected", () => {
    expect(messageBody.safeParse("").success).toBe(false);
    expect(messageBody.safeParse("  \u0007‮ ").success).toBe(false); // nothing left after cleaning
    expect(messageBody.safeParse("x".repeat(2001)).success).toBe(false);
    expect(messageBody.parse("x".repeat(2000))).toHaveLength(2000);
  });

  test("names longer than 60 chars are rejected", () => {
    expect(visitorName.safeParse("س".repeat(61)).success).toBe(false);
    expect(visitorName.parse("س".repeat(60))).toHaveLength(60);
    expect(visitorName.safeParse("   ").success).toBe(false);
  });

  test("non-strings are rejected", () => {
    expect(messageBody.safeParse({ not: "" }).success).toBe(false);
    expect(visitorName.safeParse(42).success).toBe(false);
  });
});
