"use server";

import { headers } from "next/headers";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { AppError, type AppErrorCode } from "@/shared/errors/app-error";

export type ActionResult = { ok: true } | { ok: false; code: AppErrorCode | "INTERNAL" };

/** Server action for the workspace switcher. Membership is checked by switchWorkspace. */
export async function switchWorkspaceAction(workspaceId: string): Promise<ActionResult> {
  try {
    await switchWorkspace(await headers(), workspaceId);
    return { ok: true };
  } catch (error) {
    return { ok: false, code: error instanceof AppError ? error.code : "INTERNAL" };
  }
}
