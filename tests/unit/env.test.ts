import { describe, expect, test } from "vitest";
import { parseEnv, sttConfigured, whatsappConfigured } from "@/shared/config/env";

const valid = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  EMAIL_TRANSPORT: "memory",
  SMTP_HOST: "localhost",
  SMTP_PORT: "1025",
  EMAIL_FROM: "Test <no-reply@localhost>",
};

describe("parseEnv", () => {
  test("rejects a short auth secret", () => {
    expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  test("applies defaults", () => {
    const e = parseEnv(valid);
    expect(e.TRUST_PROXY).toBe(false);
    expect(e.LOG_LEVEL).toBe("info");
    expect(e.SMTP_PORT).toBe(1025);
  });

  test("rejects unknown email transport", () => {
    expect(() => parseEnv({ ...valid, EMAIL_TRANSPORT: "carrier-pigeon" })).toThrow(/EMAIL_TRANSPORT/);
  });

  test("reads TRUST_PROXY=true as a boolean", () => {
    expect(parseEnv({ ...valid, TRUST_PROXY: "true" }).TRUST_PROXY).toBe(true);
  });

  test("names every missing required key", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL[\s\S]*REDIS_URL/);
  });

  test("treats empty optional Google keys as absent", () => {
    const e = parseEnv({ ...valid, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
    expect(e.GOOGLE_CLIENT_ID).toBeUndefined();
  });

  test("OPENROUTER_PROVIDERS is a comma-separated list of host slugs; empty → any host", () => {
    const hosts = (value?: string) => parseEnv({ ...valid, OPENROUTER_PROVIDERS: value }).OPENROUTER_PROVIDERS;
    expect(hosts("inceptron/fp4, doubleword/fp8/eu")).toEqual(["inceptron/fp4", "doubleword/fp8/eu"]);
    expect([hosts(undefined), hosts("")]).toEqual([[], []]);
    // A typo must stop the start, never open the door to every host.
    for (const bad of [",", " ", "inceptron/fp4,", "Inceptron fp4", "inceptron/fp4;doubleword"]) expect(() => hosts(bad)).toThrow(/OPENROUTER_PROVIDERS/);
  });

  test("OPENROUTER_API_KEY without OPENROUTER_MODEL is rejected and names the model key", () => {
    expect(() => parseEnv({ ...valid, OPENROUTER_API_KEY: "sk-or-secret-value" })).toThrow(/OPENROUTER_MODEL/);
  });

  test("neither OpenRouter key set is valid; both set are read", () => {
    const none = parseEnv({ ...valid, OPENROUTER_API_KEY: "", OPENROUTER_MODEL: "" });
    expect([none.OPENROUTER_API_KEY, none.OPENROUTER_MODEL]).toEqual([undefined, undefined]);
    const both = parseEnv({ ...valid, OPENROUTER_API_KEY: "sk-or-x", OPENROUTER_MODEL: "vendor/model" });
    expect([both.OPENROUTER_API_KEY, both.OPENROUTER_MODEL]).toEqual(["sk-or-x", "vendor/model"]);
  });

  test("the error message never contains the OpenRouter key's value", () => {
    let message = "";
    try {
      parseEnv({ ...valid, OPENROUTER_API_KEY: "sk-or-secret-value" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/OPENROUTER_MODEL/);
    expect(message).not.toContain("sk-or-secret-value");
  });

  describe("env: VAPID keys all-or-none", () => {
    const vapid = { VAPID_PUBLIC_KEY: "BPublicKey-value", VAPID_PRIVATE_KEY: "private-secret-value", VAPID_SUBJECT: "mailto:ops@example.com" };

    test("none set (or empty) is valid: Push is simply unavailable", () => {
      const e = parseEnv({ ...valid, VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" });
      expect([e.VAPID_PUBLIC_KEY, e.VAPID_PRIVATE_KEY, e.VAPID_SUBJECT]).toEqual([undefined, undefined, undefined]);
    });

    test("all three set are read; the subject may be mailto: or https:", () => {
      expect(parseEnv({ ...valid, ...vapid }).VAPID_SUBJECT).toBe("mailto:ops@example.com");
      expect(parseEnv({ ...valid, ...vapid, VAPID_SUBJECT: "https://example.com" }).VAPID_SUBJECT).toBe("https://example.com");
    });

    test("one or two set → rejected, naming the missing keys, never the values", () => {
      let message = "";
      try {
        parseEnv({ ...valid, VAPID_PRIVATE_KEY: vapid.VAPID_PRIVATE_KEY });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/VAPID_PUBLIC_KEY/);
      expect(message).toMatch(/VAPID_SUBJECT/);
      expect(message).not.toContain("private-secret-value");
      expect(() => parseEnv({ ...valid, ...vapid, VAPID_SUBJECT: "" })).toThrow(/VAPID_SUBJECT/);
    });

    test("a subject that is neither mailto: nor https: is rejected", () => {
      expect(() => parseEnv({ ...valid, ...vapid, VAPID_SUBJECT: "http://example.com" })).toThrow(/VAPID_SUBJECT/);
    });
  });
  describe("env: WhatsApp (Part 3b)", () => {
    const wa = {
      WHATSAPP_APP_SECRET: "app-secret-value",
      WHATSAPP_VERIFY_TOKEN: "verify-token-value",
      WHATSAPP_ACCESS_TOKEN: "access-token-value",
      WHATSAPP_GRAPH_VERSION: "v23.0",
    };

    test("WhatsApp vars: all four or none; GRAPH_VERSION must match v<n>.0; CRON_SECRET ≥ 32 chars when set", () => {
      const none = parseEnv({ ...valid, WHATSAPP_APP_SECRET: "", WHATSAPP_VERIFY_TOKEN: "", WHATSAPP_ACCESS_TOKEN: "", WHATSAPP_GRAPH_VERSION: "" });
      expect(whatsappConfigured(none)).toBe(false);
      const all = parseEnv({ ...valid, ...wa });
      expect(whatsappConfigured(all)).toBe(true);
      expect(all.WHATSAPP_GRAPH_VERSION).toBe("v23.0");

      let message = "";
      try {
        parseEnv({ ...valid, WHATSAPP_ACCESS_TOKEN: wa.WHATSAPP_ACCESS_TOKEN });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/WHATSAPP_APP_SECRET/);
      expect(message).toMatch(/WHATSAPP_VERIFY_TOKEN/);
      expect(message).toMatch(/WHATSAPP_GRAPH_VERSION/);
      expect(message).not.toContain("access-token-value");

      for (const bad of ["23.0", "v23", "v23.1", "latest"]) {
        expect(() => parseEnv({ ...valid, ...wa, WHATSAPP_GRAPH_VERSION: bad })).toThrow(/WHATSAPP_GRAPH_VERSION/);
      }

      expect(parseEnv({ ...valid, CRON_SECRET: "" }).CRON_SECRET).toBeUndefined();
      expect(() => parseEnv({ ...valid, CRON_SECRET: "c".repeat(31) })).toThrow(/CRON_SECRET/);
      expect(parseEnv({ ...valid, CRON_SECRET: "c".repeat(32) }).CRON_SECRET).toBe("c".repeat(32));
    });
  });
  test("STT vars: all three or none; STORAGE_DRIVER only 'local'", () => {
    const stt = { STT_BASE_URL: "https://api.groq.com/openai/v1", STT_API_KEY: "stt-secret-value", STT_MODEL: "whisper-large-v3-turbo" };
    const none = parseEnv(valid);
    expect(sttConfigured(none)).toBe(false);
    expect(none.STORAGE_DRIVER).toBe("local");
    expect(none.STORAGE_LOCAL_DIR).toBe("./storage");
    expect(sttConfigured(parseEnv({ ...valid, ...stt }))).toBe(true);

    let message = "";
    try {
      parseEnv({ ...valid, STT_API_KEY: stt.STT_API_KEY });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/STT_BASE_URL/);
    expect(message).toMatch(/STT_MODEL/);
    expect(message).not.toContain("stt-secret-value");
    expect(() => parseEnv({ ...valid, ...stt, STT_BASE_URL: "not a url" })).toThrow(/STT_BASE_URL/);

    expect(() => parseEnv({ ...valid, STORAGE_DRIVER: "s3" })).toThrow(/STORAGE_DRIVER/);
    expect(parseEnv({ ...valid, STORAGE_LOCAL_DIR: "D:/media" }).STORAGE_LOCAL_DIR).toBe("D:/media");
  });
});
