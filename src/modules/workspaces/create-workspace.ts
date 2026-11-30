import { z } from "zod";
import { recordAudit } from "@/modules/audit/record";
import { WORKSPACE_TEMPLATES } from "@/modules/crm/templates";
import { auth } from "@/modules/identity/auth";
import { slugifyWorkspaceName } from "@/modules/workspaces/slug";
import { AppError } from "@/shared/errors/app-error";
import { SUPPORTED_LOCALES } from "@/shared/i18n/config";

const createWorkspaceInput = z.object({
  name: z.string().trim().min(2).max(80),
  country: z.string().trim().regex(/^[A-Z]{2}$/).default("SA"),
  timezone: z.string().trim().min(1).max(64).default("Asia/Riyadh"),
  defaultLocale: z.enum(SUPPORTED_LOCALES).default("ar"),
  template: z.enum(WORKSPACE_TEMPLATES).default("GENERAL"),
});

export type CreateWorkspaceInput = z.input<typeof createWorkspaceInput>;

const SLUG_ATTEMPTS = 3;

/** Creates a workspace for the signed-in user, who becomes its owner; the new workspace becomes active. */
export async function createWorkspace(
  headers: Headers,
  input: CreateWorkspaceInput,
): Promise<{ id: string; slug: string }> {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED");

  const parsed = createWorkspaceInput.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");

  for (let attempt = 1; attempt <= SLUG_ATTEMPTS; attempt++) {
    const slug = slugifyWorkspaceName(parsed.data.name);
    try {
      const workspace = await auth.api.createOrganization({ headers, body: { ...parsed.data, slug } });
      if (!workspace) throw new Error("createOrganization returned nothing");
      await recordAudit({
        workspaceId: workspace.id,
        actorType: "USER",
        actorId: session.user.id,
        action: "workspace.created",
        entityType: "Workspace",
        entityId: workspace.id,
      });
      return { id: workspace.id, slug: workspace.slug };
    } catch (error) {
      const slugTaken = error instanceof Error && /already exists/i.test(error.message);
      if (!slugTaken || attempt === SLUG_ATTEMPTS) throw error;
    }
  }
  throw new AppError("CONFLICT");
}
