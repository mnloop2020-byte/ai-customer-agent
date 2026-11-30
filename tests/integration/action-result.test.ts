import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createContact } from "@/modules/crm/contacts";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { run, runAction } from "@/shared/errors/action-result";
import { AppError } from "@/shared/errors/app-error";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("server action results", () => {
  test("a duplicate customer → { ok: false, code: CONFLICT, existingId } so the form can link to it", async () => {
    const { headers } = await signUpVerified("o@x.com");
    await createWorkspace(headers, { name: "Clinic" });
    const first = await runAction(() => createContact(headers, { displayName: "سارة", phone: "0551234567" }));
    expect(first).toMatchObject({ ok: true, value: { contactId: expect.any(String) } });
    const existingId = first.ok ? first.value.contactId : "";

    const duplicate = await runAction(() => createContact(headers, { displayName: "Sara", phone: "+966551234567" }));
    expect(duplicate).toEqual({ ok: false, code: "CONFLICT", existingId });
  });

  test("other app errors carry only their code; unexpected errors become INTERNAL", async () => {
    expect(await run(async () => {})).toEqual({ ok: true });
    expect(await run(async () => Promise.reject(new AppError("FORBIDDEN")))).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(await run(async () => Promise.reject(new AppError("CONFLICT")))).toEqual({ ok: false, code: "CONFLICT" });
    expect(await run(async () => Promise.reject(new Error("db exploded: secret detail")))).toEqual({
      ok: false,
      code: "INTERNAL",
    });
  });
});
