import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { GET as recoverRoute } from "@/app/api/workspaces/recover/route";
import { getWorkspaceContext } from "@/modules/workspaces/context";
import { removeMember, listMembers } from "@/modules/workspaces/members";
import { listMyWorkspaces, recoverActiveWorkspace } from "@/modules/workspaces/switch";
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

describe("recoverActiveWorkspace", () => {
  test("a user removed from the active workspace is moved to another workspace they belong to", async () => {
    const ahmed = await signUpVerified("ahmed@x.com");
    const own = await createWorkspace(ahmed.headers, { name: "Ahmed's office" });
    const sara = await signUpVerified("sara@x.com");
    const clinic = await createWorkspace(sara.headers, { name: "Clinic" });
    const { invitationId } = await inviteMember(sara.headers, { email: "ahmed@x.com" });
    await acceptInvitation(ahmed.headers, invitationId);
    expect((await getWorkspaceContext(ahmed.headers))?.workspaceId).toBe(clinic.id);

    const ahmedInClinic = (await listMembers(sara.headers)).find((m) => m.email === "ahmed@x.com")!;
    await removeMember(sara.headers, ahmedInClinic.memberId);
    expect(await getWorkspaceContext(ahmed.headers)).toBeNull();

    expect(await recoverActiveWorkspace(ahmed.headers)).toBe(true);
    expect(await getWorkspaceContext(ahmed.headers)).toMatchObject({ workspaceId: own.id, role: "owner" });
  });

  test("the recover route sends a removed member home and a user with no workspace to onboarding", async () => {
    const call = (headers: Headers) =>
      recoverRoute(new Request("http://localhost:3000/api/workspaces/recover", { headers }));

    const ahmed = await signUpVerified("route-ahmed@x.com");
    await createWorkspace(ahmed.headers, { name: "Own" });
    const sara = await signUpVerified("route-sara@x.com");
    await createWorkspace(sara.headers, { name: "Clinic" });
    const { invitationId } = await inviteMember(sara.headers, { email: "route-ahmed@x.com" });
    await acceptInvitation(ahmed.headers, invitationId);
    const member = (await listMembers(sara.headers)).find((m) => m.email === "route-ahmed@x.com")!;
    await removeMember(sara.headers, member.memberId);

    const home = await call(ahmed.headers);
    expect(home.status).toBe(303);
    expect(new URL(home.headers.get("location")!).pathname).toBe("/");

    const lone = await signUpVerified("route-lone@x.com");
    const onboarding = await call(lone.headers);
    expect(new URL(onboarding.headers.get("location")!).pathname).toBe("/onboarding/workspace");
  });

  test("a user with no remaining workspace is not recovered (onboarding is right for them)", async () => {
    const lone = await signUpVerified("lone@x.com");
    expect(await recoverActiveWorkspace(lone.headers)).toBe(false);
    expect(await recoverActiveWorkspace(new Headers())).toBe(false);
  });

  test("a user whose active workspace is still valid is left alone", async () => {
    const owner = await signUpVerified("fine@x.com");
    const ws = await createWorkspace(owner.headers, { name: "Fine" });
    expect(await recoverActiveWorkspace(owner.headers)).toBe(false);
    expect((await getWorkspaceContext(owner.headers))?.workspaceId).toBe(ws.id);
  });
});
