"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createWorkspace, type CreateWorkspaceInput } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, cancelInvitation, inviteMember, removeMember } from "@/modules/workspaces/members";
import { timezoneOf } from "@/modules/workspaces/regions";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { AppError, type AppErrorCode } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";

export type ActionResult = { ok: true } | { ok: false; code: AppErrorCode | "INTERNAL" };

/** Runs a module function and converts the outcome into a serializable result the form can translate. */
async function run(fn: () => Promise<unknown>): Promise<ActionResult> {
  try {
    await fn();
    return { ok: true };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, code: error.code };
    logger.error({ err: error }, "server action failed");
    return { ok: false, code: "INTERNAL" };
  }
}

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
