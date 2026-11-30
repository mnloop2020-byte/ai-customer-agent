import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { cancelInvitation, getInvitationPreview, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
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

async function pendingInvite(email = "ahmed@clinic.com") {
  const owner = await signUpVerified("owner@clinic.com", undefined, "Sara");
  await createWorkspace(owner.headers, { name: "عيادة النخبة" });
  const { invitationId } = await inviteMember(owner.headers, { email });
  return { owner, invitationId };
}

describe("getInvitationPreview", () => {
  test("shows the workspace, inviter and invited email for a pending invitation", async () => {
    const { invitationId } = await pendingInvite();
    expect(await getInvitationPreview(invitationId)).toEqual({
      state: "pending",
      workspaceName: "عيادة النخبة",
      inviterName: "Sara",
      email: "ahmed@clinic.com",
    });
  });

  test("expired, cancelled and unknown invitations reveal nothing", async () => {
    const { owner, invitationId } = await pendingInvite();
    expect(await getInvitationPreview("does-not-exist")).toEqual({ state: "unavailable" });

    await prisma.invitation.update({ where: { id: invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await getInvitationPreview(invitationId)).toEqual({ state: "unavailable" });

    const { invitationId: second } = await inviteMember(owner.headers, { email: "other@x.com" });
    await cancelInvitation(owner.headers, second);
    expect(await getInvitationPreview(second)).toEqual({ state: "unavailable" });
  });
});
