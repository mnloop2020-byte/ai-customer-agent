import { describe, expect, test } from "vitest";
import { ActivityType } from "@/generated/prisma/enums";
import { directionOf, resolveLocale, SUPPORTED_LOCALES } from "@/shared/i18n/config";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";

describe("resolveLocale", () => {
  test("user preference wins over cookie and browser", () => {
    expect(resolveLocale({ userLocale: "en", cookieLocale: "ar", acceptLanguage: "ar" })).toBe("en");
  });

  test("cookie wins over browser when no user preference", () => {
    expect(resolveLocale({ cookieLocale: "en", acceptLanguage: "ar-SA" })).toBe("en");
  });

  test("unsupported values are ignored and fall back to Arabic", () => {
    expect(resolveLocale({ userLocale: "tr", cookieLocale: "xx", acceptLanguage: "fr-FR,de;q=0.8" })).toBe("ar");
  });

  test("accept-language picks the best supported language by order and quality", () => {
    expect(resolveLocale({ acceptLanguage: "en-US,en;q=0.9" })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "fr;q=0.9,en;q=0.8,ar;q=0.7" })).toBe("en");
    expect(resolveLocale({ acceptLanguage: "ar;q=0.3,en;q=0.9" })).toBe("en");
  });

  test("nothing provided → Arabic", () => {
    expect(resolveLocale({})).toBe("ar");
    expect(resolveLocale({ userLocale: null, cookieLocale: null, acceptLanguage: null })).toBe("ar");
  });
});

describe("directionOf", () => {
  test("Arabic is right-to-left, English left-to-right", () => {
    expect(directionOf("ar")).toBe("rtl");
    expect(directionOf("en")).toBe("ltr");
  });
});

function flattenKeys(value: unknown, prefix = ""): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return { [prefix]: value };
  return Object.entries(value).reduce<Record<string, unknown>>(
    (acc, [key, child]) => ({ ...acc, ...flattenKeys(child, prefix ? `${prefix}.${key}` : key) }),
    {},
  );
}

describe("message files", () => {
  const files = { ar: flattenKeys(ar), en: flattenKeys(en) };

  test("every supported locale has a message file", () => {
    expect(Object.keys(files).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  test("ar and en have identical keys", () => {
    expect(Object.keys(files.ar).sort()).toEqual(Object.keys(files.en).sort());
  });

  test("no message is empty", () => {
    for (const [locale, messages] of Object.entries(files)) {
      for (const [key, value] of Object.entries(messages)) {
        expect(typeof value === "string" && value.trim().length > 0, `${locale}:${key}`).toBe(true);
      }
    }
  });

  test("placeholders match between languages", () => {
    const placeholders = (s: unknown) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(files.ar)) {
      expect(placeholders(files.ar[key]), key).toEqual(placeholders(files.en[key]));
    }
  });
});

describe("timeline labels", () => {
  test("every ActivityType has a label in Arabic and English", () => {
    for (const [locale, messages] of [["ar", ar], ["en", en]] as const) {
      const labels = messages.activity as Record<string, string>;
      const missing = Object.values(ActivityType).filter((type) => !labels[type]);
      expect(missing, `${locale} activity labels`).toEqual([]);
    }
  });
});
