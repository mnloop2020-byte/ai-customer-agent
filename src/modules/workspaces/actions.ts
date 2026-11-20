"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createWorkspace, type CreateWorkspaceInput } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, cancelInvitation, inviteMember, removeMember } from "@/modules/workspaces/members";
import { timezoneOf } from "@/modules/workspaces/regions";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { run, type ActionResult } from "@/shared/errors/action-result";

export async function switchWorkspaceAction(workspaceId: string): Promise<ActionResult> {
  return run(async () => switchWorkspace(await headers(), workspaceId));
}

/** On success the server navigates to the dashboard (redirect must stay outside try/catch). */
export async function createWorkspaceAction(input: {
  name: string;
  country: string;
  defaultLocale: "ar" | "en";
  template: string; // validated by createWorkspace (unknown values → VALIDATION)
}): Promise<ActionResult> {
  const result = await run(async () =>
    createWorkspace(await headers(), {
      ...input,
      template: input.template as CreateWorkspaceInput["template"],
      timezone: timezoneOf(input.country),
    }),
  );
  if (result.ok) redirect("/");
  return result;
}

export async function inviteMemberAction(email: string): Promise<ActionResult> {
  const result = await run(async () => inviteMember(await headers(), { email }));
  revalidatePath("/settings/members");
  return result;
}

export async function cancelInvitationAction(invitationId: string): Promise<ActionResult> {
  const result = await run(async () => cancelInvitation(await headers(), invitationId));
  revalidatePath("/settings/members");
  return result;
}

export async function removeMemberAction(memberId: string): Promise<ActionResult> {
  const result = await run(async () => removeMember(await headers(), memberId));
  revalidatePath("/settings/members");
  return result;
}

/** On success the server navigates to the dashboard of the joined workspace. */
export async function acceptInvitationAction(invitationId: string): Promise<ActionResult> {
  const result = await run(async () => acceptInvitation(await headers(), invitationId));
  if (result.ok) redirect("/");
  return result;
}
