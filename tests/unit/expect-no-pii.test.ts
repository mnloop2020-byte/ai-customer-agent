import { describe, expect, test } from "vitest";
import { expectNoPii } from "../helpers/crm";

const entry = (value: unknown) => [{ data: { value } }];

describe("expectNoPii", () => {
  test.each(["0551234567", "+966 55 123 4567", "٠٥٥١٢٣٤٥٦٧", "+٩٦٦ ٥٥ ١٢٣ ٤٥٦٧", "۰۵۵۱۲۳۴۵۶۷", "sara@mail.com"])(
    "catches %s",
    (value) => {
      expect(() => expectNoPii(entry(value))).toThrow();
    },
  );

  test.each(["cmw6070012tg", "2026-12-01T07:00:00.000Z", "displayName,phone", "QUALIFIED"])("allows %s", (value) => {
    expect(() => expectNoPii(entry(value))).not.toThrow();
  });
});
