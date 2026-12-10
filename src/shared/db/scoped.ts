import { prisma } from "@/shared/db/client";

/**
 * Prisma client property names of tables owned by a workspace (they all have `workspaceId`).
 * Every later part appends its tenant tables here (contacts, conversations, messages, ...).
 */
export const TENANT_MODELS = [
  "auditLog",
  "contact",
  "contactIdentity",
  "lead",
  "appointmentRequest",
  "contactNote",
  "contactConsent",
  "contactActivity",
  "conversation",
  "message",
  "agentSettings",
  "knowledgeItem",
  "unansweredQuestion",
  "agentRun",
  "quickReply",
  "notificationSettings",
  "pushSubscription",
  "whatsAppNumber",
  "messageMedia",
  "closure",
] as const;

/**
 * Relation fields on NON-tenant models that lead to tenant rows (e.g. Organization.auditLogs).
 * They are refused in include/select, because the scope cannot be applied to nested reads.
 * Add the back-relation of every new tenant table here.
 */
export const TENANT_RELATIONS = [
  // Organization →
  "auditLogs",
  "tenantContacts",
  "tenantContactIdentities",
  "tenantLeads",
  "tenantAppointmentRequests",
  "tenantContactNotes",
  "tenantContactConsents",
  "tenantContactActivities",
  "tenantConversations",
  "tenantMessages",
  "tenantAgentSettings",
  "tenantKnowledgeItems",
  "tenantUnansweredQuestions",
  "tenantAgentRuns",
  "tenantQuickReplies",
  "tenantNotificationSettings",
  "tenantPushSubscriptions",
  "tenantWhatsAppNumbers",
  "tenantMessageMedia",
  "tenantClosures",
  // Member →
  "assignedContacts",
  "decidedAppointments",
  "authoredNotes",
  "recordedConsents",
  "memberNotificationSettings",
  "memberPushSubscriptions",
] as const;

const TENANT_MODEL_NAMES = new Set<string>(TENANT_MODELS.map((m) => m.charAt(0).toUpperCase() + m.slice(1)));

/** Tenant tables whose rows are evidence (consent proof for PDPL): new rows only, never changed or removed. */
const APPEND_ONLY_MODELS = new Set<string>(["ContactConsent"]);
const CHANGING_OPERATIONS = new Set(["update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);
const TENANT_RELATION_NAMES = new Set<string>(TENANT_RELATIONS);

/** The relation field on tenant tables that points at the workspace. Writes must use `workspaceId`. */
const WORKSPACE_RELATION = "workspace";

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
type Row = Record<string, unknown>;
type Args = Row & { where?: Row; data?: unknown; create?: unknown; update?: unknown; include?: unknown; select?: unknown };

/**
 * ANDs the workspace condition onto the caller's `where`, keeping the caller's top-level keys
 * (required for unique lookups). Asking for another workspace's rows therefore matches nothing.
 */
function scopeWhere(where: Row | undefined, workspaceId: string): Row {
  const existing = where?.AND;
  const and = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
  return { ...(where ?? {}), AND: [...and, { workspaceId }] };
}

/** Rejects writes that would place a row in another workspace (directly or through the relation). */
function checkWrite(data: unknown, workspaceId: string): void {
  const rows = Array.isArray(data) ? data : [data];
  for (const row of rows as Array<Row | undefined>) {
    if (!row) continue;
    if (WORKSPACE_RELATION in row) {
      throw new Error("Refusing a workspace relation write; tenant rows are bound to the current workspace");
    }
    if (row.workspaceId !== undefined && row.workspaceId !== workspaceId) {
      throw new Error("Refusing to write a row for another workspace");
    }
  }
}

function withWorkspace(data: unknown, workspaceId: string): Row {
  checkWrite(data, workspaceId);
  return { ...((data ?? {}) as Row), workspaceId };
}

/** Throws if include/select (at any depth, including _count) names a relation that leads to tenant rows. */
function refuseTenantRelations(shape: unknown): void {
  if (!shape || typeof shape !== "object") return;
  for (const [key, value] of Object.entries(shape as Row)) {
    if (TENANT_RELATION_NAMES.has(key) && value) {
      throw new Error(`Refusing to read tenant relation "${key}" outside scopedDb's tenant models`);
    }
    if (value && typeof value === "object") {
      const nested = value as Row;
      refuseTenantRelations(nested.include ?? nested.select ?? nested);
    }
  }
}

/**
 * A Prisma client that confines every query on tenant tables to one workspace:
 * - reads/updates/deletes get `AND workspaceId = <this workspace>` added to `where`;
 * - creates get `workspaceId` filled in; a different value or a `workspace` relation write throws;
 * - updates/upserts may not change `workspaceId` or write the `workspace` relation;
 * - non-tenant models may not include/select relations that lead to tenant rows;
 * - append-only tables (the consent log) refuse update/upsert/delete.
 * Rows of other workspaces therefore behave as if they do not exist.
 */
export function scopedDb(scope: WorkspaceScope) {
  const { workspaceId } = scope;
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const a = { ...((args ?? {}) as Args) };

          if (!TENANT_MODEL_NAMES.has(model)) {
            refuseTenantRelations(a.include);
            refuseTenantRelations(a.select);
            return query(args);
          }

          if (APPEND_ONLY_MODELS.has(model) && CHANGING_OPERATIONS.has(operation)) {
            throw new Error(`Refusing ${operation} on ${model}: the table is append-only`);
          }
          if (WHERE_OPERATIONS.has(operation)) a.where = scopeWhere(a.where, workspaceId);

          switch (operation) {
            case "create":
              a.data = withWorkspace(a.data, workspaceId);
              break;
            case "createMany":
            case "createManyAndReturn":
              a.data = (Array.isArray(a.data) ? a.data : [a.data]).map((row) => withWorkspace(row, workspaceId));
              break;
            case "update":
            case "updateMany":
            case "updateManyAndReturn":
              checkWrite(a.data, workspaceId);
              break;
            case "upsert":
              a.create = withWorkspace(a.create, workspaceId);
              checkWrite(a.update, workspaceId);
              break;
          }
          return query(a as typeof args);
        },
      },
    },
  });
}

type ScopedDb = ReturnType<typeof scopedDb>;
/** The client inside `scopedDb(ctx).$transaction(async (tx) => …)`: still confined to the workspace. */
export type ScopedTx = Omit<ScopedDb, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
