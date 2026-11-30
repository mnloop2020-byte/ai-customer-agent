import { Writable } from "node:stream";
import { beforeEach, describe, expect, test } from "vitest";
import { createLogger } from "@/shared/logging/logger";

let output: string[] = [];
const sink = new Writable({
  write(chunk, _encoding, done) {
    output.push(chunk.toString());
    done();
  },
});
const log = createLogger(sink, "info");
const lines = () => output;

beforeEach(() => {
  output = [];
});

describe("logger redaction", () => {
  test("redacts secrets and personal data at any depth", () => {
    log.info(
      {
        password: "p4ss",
        token: "tok-123",
        user: { email: "sara@clinic.com", phone: "+966551234567" },
        headers: { authorization: "Bearer abc", cookie: "session=xyz" },
        message: { body: "عندي ألم في ضرسي" },
        contact: { profile: { email: "deep@x.com", phone: "+905551112233" } },
      },
      "evt",
    );
    const out = lines()[0];
    for (const secret of [
      "p4ss",
      "tok-123",
      "sara@clinic.com",
      "+966551234567",
      "Bearer abc",
      "session=xyz",
      "عندي ألم",
      "deep@x.com",
      "+905551112233",
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("[REDACTED]");
  });

  test("keeps non-sensitive fields", () => {
    log.info({ workspaceId: "w1", action: "member.invited" }, "x");
    expect(lines()[0]).toContain("w1");
    expect(lines()[0]).toContain("member.invited");
  });

  test("writes structured JSON", () => {
    log.info({ requestId: "r1" }, "hello");
    const parsed = JSON.parse(lines()[0]);
    expect(parsed.msg).toBe("hello");
    expect(parsed.requestId).toBe("r1");
  });
});
