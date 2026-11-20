import { prisma } from "@/shared/db/client";

/**
 * Prisma client property names of tables owned by a workspace (they all have `workspaceId`).
 * Every later part appends its tenant tables here (contacts, conversations, messages, ...).
 */
export const TENANT_MODELS = ["auditLog"] as const;

const TENANT_MODEL_NAMES = new Set<string>(TENANT_MODELS.map((m) => m.charAt(0).toUpperCase() + m.slice(1)));

/** Operations whose `where` is narrowed to the workspace. */
const WHERE_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

type WorkspaceScope = { workspaceId: string };
type Args = Record<string, unknown> & { where?: Record<string, unknown>; data?: unknown; create?: unknown };

/**
 * ANDs the workspace condition onto the caller's `where`, keeping the caller's top-level keys
 * (required for unique lookups). Asking for another workspace's rows therefore matches nothing.
 */
function scopeWhere(where: Record<string, unknown> | undefined, workspaceId: string): Record<string, unknown> {
  const existing = where?.AND;
  const and = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
  return { ...(where ?? {}), AND: [...and, { workspaceId }] };
}

function withWorkspace(data: unknown, workspaceId: string): Record<string, unknown> {
  const row = (data ?? {}) as Record<string, unknown>;
  if (row.workspaceId !== undefined && row.workspaceId !== workspaceId) {
    throw new Error("Refusing to write a row for another workspace");
  }
  return { ...row, workspaceId };
}

/**
 * A Prisma client that confines every query on tenant tables to one workspace:
 * reads/updates/deletes get `AND workspaceId = <this workspace>` added to `where`,
 * creates get `workspaceId` filled in (a different explicit value throws).
 * Rows of other workspaces therefore behave as if they do not exist.
 */
export function scopedDb(scope: WorkspaceScope) {
  const { workspaceId } = scope;
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODEL_NAMES.has(model)) return query(args);
          const a = { ...(args as Args) };

          if (WHERE_OPERATIONS.has(operation)) a.where = scopeWhere(a.where, workspaceId);
          if (operation === "create") a.data = withWorkspace(a.data, workspaceId);
          if (operation === "upsert") a.create = withWorkspace(a.create, workspaceId);
          if (operation === "createMany" || operation === "createManyAndReturn") {
            a.data = (Array.isArray(a.data) ? a.data : [a.data]).map((row) => withWorkspace(row, workspaceId));
          }
          if (["update", "updateMany", "updateManyAndReturn", "upsert"].includes(operation) && a.data) {
            const data = a.data as Record<string, unknown>;
            if (data.workspaceId !== undefined && data.workspaceId !== workspaceId) {
              throw new Error("Refusing to move a row to another workspace");
            }
          }
          return query(a as typeof args);
        },
      },
    },
  });
}
