import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { listMyWorkspaces } from "@/modules/workspaces/switch";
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

describe("listMyWorkspaces", () => {
  test("lists only the user's memberships, marks the active one, with the role in each", async () => {
    const sara = await signUpVerified("sara@x.com");
    const clinic = await createWorkspace(sara.headers, { name: "عيادة النخبة" });
    const other = await signUpVerified("other@x.com");
    const office = await createWorkspace(other.headers, { name: "مكتب الرياض" });
    await createWorkspace((await signUpVerified("stranger@x.com")).headers, { name: "Not mine" });

    const { invitationId } = await inviteMember(other.headers, { email: "sara@x.com" });
    await acceptInvitation(sara.headers, invitationId); // office becomes active for Sara

    const list = await listMyWorkspaces(sara.headers);
    expect(list).toEqual(
      expect.arrayContaining([
        { id: clinic.id, name: "عيادة النخبة", role: "owner", active: false },
        { id: office.id, name: "مكتب الرياض", role: "staff", active: true },
      ]),
    );
    expect(list).toHaveLength(2);
  });

  test("no session → empty list", async () => {
    expect(await listMyWorkspaces(new Headers())).toEqual([]);
  });
});
