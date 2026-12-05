import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { resolveOpenTarget } from "@/modules/notifications/open";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

// Spec §5.6: an alert's link opens the conversation in the right workspace. The link carries the workspace id;
// the page decides, from the session, whether to open directly, switch workspace first, or show not found.

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("alert open link", () => {
  test("open link: same workspace → redirect to the conversation", async () => {
    const owner = await signUpVerified("owner@a.test");
    const { id } = await createWorkspace(owner.headers, { name: "منشأة" });
    expect(await resolveOpenTarget(owner.headers, id, "conv_1")).toBe("redirect");
  });

  test("open link: other workspace of the user → switch; not a member → not_found", async () => {
    const owner = await signUpVerified("owner@a.test");
    const { id: first } = await createWorkspace(owner.headers, { name: "منشأة" });
    const { id: second } = await createWorkspace(owner.headers, { name: "فرع" }); // now active
    expect(await resolveOpenTarget(owner.headers, first, "conv_1")).toBe("switch");
    await switchWorkspace(owner.headers, first);
    expect(await resolveOpenTarget(owner.headers, second, "conv_1")).toBe("switch");

    const stranger = await signUpVerified("stranger@b.test");
    const { id: strangers } = await createWorkspace(stranger.headers, { name: "غريب" });
    expect(await resolveOpenTarget(owner.headers, strangers, "conv_1")).toBe("not_found");
    expect(await resolveOpenTarget(owner.headers, "no-such-workspace", "conv_1")).toBe("not_found");
  });

  test("malformed ids → not_found; no session → UNAUTHENTICATED", async () => {
    const owner = await signUpVerified("owner@a.test");
    const { id } = await createWorkspace(owner.headers, { name: "منشأة" });
    expect(await resolveOpenTarget(owner.headers, id, "")).toBe("not_found");
    expect(await resolveOpenTarget(owner.headers, "x".repeat(300), "conv_1")).toBe("not_found");
    await expect(resolveOpenTarget(new Headers(), id, "conv_1")).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "UNAUTHENTICATED",
    );
  });
});
