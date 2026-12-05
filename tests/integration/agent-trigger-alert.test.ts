import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter, flushAfter, pendingAfter } from "../helpers/after-queue";
import { signUpVerified } from "../helpers/auth";

// Review Focus 3: the agent turn throws (bug, model down) → the team is still alerted. The turn is mocked for
// this whole file; everything else (scheduling, considerAlert, notify, email) is real.
vi.mock("@/modules/agent/turn", () => ({
  runAgentTurn: vi.fn(async () => {
    throw new Error("model provider down");
  }),
}));

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
});

afterAll(async () => {
  await redis.quit();
});

describe("scheduleAgentTurn → considerAlert", () => {
  test("runAgentTurn throws → considerAlert still runs", async () => {
    const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
    const { id: workspaceId } = await createWorkspace(owner.headers, { name: "منشأة" });
    const org = await prisma.organization.update({ where: { id: workspaceId }, data: { webChatEnabled: true } });
    const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
    clearMemoryOutbox();

    await startVisitorChat(scope, { token: null, name: "سارة", clientMessageId: randomUUID(), body: "مرحبا", ip: "203.0.113.7" });
    expect(pendingAfter()).toBe(1); // one after() task: the turn, then the alert decision

    await expect(flushAfter()).rejects.toThrow("model provider down");
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]);
    const conversation = await prisma.conversation.findFirstOrThrow({ where: { workspaceId } });
    expect(conversation.alertPendingSince).toBeInstanceOf(Date);
  });
});
