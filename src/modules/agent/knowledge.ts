import { z } from "zod";
import type { KnowledgeKind, KnowledgeStatus, Prisma } from "@/generated/prisma/client";
import { recordAuditInTx } from "@/modules/audit/record";
import type { Tx } from "@/modules/crm/activity";
import { currencyForCountry } from "@/modules/crm/templates";
import { requireId } from "@/modules/crm/ids";
import { ensureSettingsRowInTx } from "@/modules/agent/settings";
import { cleanedText } from "@/modules/messaging/body";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// The business catalog the agent answers from: services (with prices), branches, policies and FAQs.
// Owner and staff both edit it. Items are archived, never deleted; archived items never reach the model.
// Audit entries carry ids and kinds only, never titles or bodies.

/** Active items per workspace: keeps the prompt (and its cost) bounded. */
export const MAX_ACTIVE_ITEMS = 300;

export type KnowledgeItemInput = {
  kind: KnowledgeKind;
  title: string;
  body?: string;
  price?: { amount: string; currency?: string; from?: boolean };
};

export type KnowledgeItemView = {
  id: string;
  kind: KnowledgeKind;
  title: string;
  body: string | null;
  /** SERVICE only. `amount` is a decimal string without trailing zeros ("800", "99.5"). */
  price: { amount: string; currency: string; from: boolean } | null;
  status: KnowledgeStatus;
  updatedAt: Date;
};

const inputSchema = z
  .object({
    kind: z.enum(["SERVICE", "BRANCH", "POLICY", "FAQ"]),
    title: cleanedText(1, 200),
    body: z.union([z.literal(""), cleanedText(0, 1000)]).optional(),
    price: z
      .object({
        amount: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/),
        currency: z.string().regex(/^[A-Z]{3}$/).optional(),
        from: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => v.kind === "SERVICE" || v.price === undefined) // only services have prices
  .refine((v) => v.kind === "SERVICE" || Boolean(v.body)); // everything but a service needs its text

const VIEW_SELECT = {
  id: true,
  kind: true,
  title: true,
  body: true,
  priceAmount: true,
  priceCurrency: true,
  priceFrom: true,
  status: true,
  updatedAt: true,
} as const;

type ItemRow = Prisma.KnowledgeItemGetPayload<{ select: typeof VIEW_SELECT }>;

function toView(row: ItemRow): KnowledgeItemView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    // Decimal#toString drops trailing zeros: 800.00 → "800", 99.50 → "99.5".
    price: row.priceAmount === null ? null : { amount: row.priceAmount.toString(), currency: row.priceCurrency, from: row.priceFrom },
    status: row.status,
    updatedAt: row.updatedAt,
  };
}

function parseInput(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const { kind, title, body, price } = parsed.data;
  return {
    kind,
    data: {
      title,
      body: body ? body : null,
      priceAmount: price ? price.amount : null,
      priceCurrency: price?.currency, // undefined → resolved by the caller (see currencyInTx)
      priceFrom: price?.from ?? false,
    },
  };
}

/** The currency of the business's country: what a price gets when none is given. */
async function currencyInTx(tx: Tx, workspaceId: string): Promise<string> {
  const { country } = await tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { country: true } });
  return currencyForCountry(country);
}

async function audit(tx: Tx, ctx: WorkspaceContext, action: string, item: { id: string; kind: KnowledgeKind }) {
  await recordAuditInTx(tx, {
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action,
    entityType: "KnowledgeItem",
    entityId: item.id,
    metadata: { kind: item.kind },
  });
}

/** The currency the catalog form suggests for a new price (owner and staff). */
export async function catalogCurrency(headers: Headers): Promise<string> {
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).$transaction((tx) => currencyInTx(tx, ctx.workspaceId));
}

/** Active items (owner and staff), most recently updated first. */
export async function listKnowledgeItems(headers: Headers, opts: { kind?: KnowledgeKind } = {}): Promise<KnowledgeItemView[]> {
  if (opts.kind !== undefined && !["SERVICE", "BRANCH", "POLICY", "FAQ"].includes(opts.kind)) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const rows = await scopedDb(ctx).knowledgeItem.findMany({
    where: { status: "ACTIVE", ...(opts.kind ? { kind: opts.kind } : {}) },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: VIEW_SELECT,
  });
  return rows.map(toView);
}

/** Active items inside a scoped transaction (what the agent may answer from). */
export async function loadActiveItemsInTx(tx: Tx): Promise<KnowledgeItemView[]> {
  const rows = await tx.knowledgeItem.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ kind: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: VIEW_SELECT,
  });
  return rows.map(toView);
}

/**
 * Creates an item inside the caller's transaction. Takes the workspace's settings-row lock first, so the
 * 300-active cap holds under concurrent creates (over the cap → CONFLICT).
 */
export async function createKnowledgeItemInTx(tx: Tx, ctx: WorkspaceContext, input: KnowledgeItemInput): Promise<KnowledgeItemView> {
  const { kind, data } = parseInput(input);
  await ensureSettingsRowInTx(tx, ctx.workspaceId);
  const active = await tx.knowledgeItem.count({ where: { status: "ACTIVE" } });
  if (active >= MAX_ACTIVE_ITEMS) throw new AppError("CONFLICT");

  if (data.priceAmount !== null) data.priceCurrency ??= await currencyInTx(tx, ctx.workspaceId);
  const row = await tx.knowledgeItem.create({
    data: { workspaceId: ctx.workspaceId, kind, ...data },
    select: VIEW_SELECT,
  });
  await audit(tx, ctx, "knowledge.created", row);
  return toView(row);
}

/** Owner and staff: adds an item. Invalid input → VALIDATION; over 300 active items → CONFLICT. */
export async function createKnowledgeItem(headers: Headers, input: KnowledgeItemInput): Promise<KnowledgeItemView> {
  parseInput(input); // fail fast before touching the session or the database
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).$transaction((tx) => createKnowledgeItemInTx(tx, ctx, input));
}

/** Owner and staff: edits an active item; its kind cannot change (→ VALIDATION). Unknown/archived → NOT_FOUND. */
export async function updateKnowledgeItem(headers: Headers, id: string, input: KnowledgeItemInput): Promise<KnowledgeItemView> {
  requireId(id);
  const { kind, data } = parseInput(input);
  const ctx = await requireWorkspaceContext(headers);

  return scopedDb(ctx).$transaction(async (tx) => {
    const existing = await tx.knowledgeItem.findFirst({ where: { id, status: "ACTIVE" }, select: { id: true, kind: true, priceAmount: true } });
    if (!existing) throw new AppError("NOT_FOUND");
    if (existing.kind !== kind) throw new AppError("VALIDATION");
    // Without a currency an existing price keeps its own (undefined = unchanged); a first price gets the country's.
    if (data.priceAmount !== null && existing.priceAmount === null) data.priceCurrency ??= await currencyInTx(tx, ctx.workspaceId);

    await tx.knowledgeItem.updateMany({ where: { id }, data });
    const row = await tx.knowledgeItem.findFirstOrThrow({ where: { id }, select: VIEW_SELECT });
    await audit(tx, ctx, "knowledge.updated", row);
    return toView(row);
  });
}

/** Owner and staff: archives an active item (the agent stops using it). Unknown/archived → NOT_FOUND. */
export async function archiveKnowledgeItem(headers: Headers, id: string): Promise<void> {
  requireId(id);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const existing = await tx.knowledgeItem.findFirst({ where: { id, status: "ACTIVE" }, select: { id: true, kind: true } });
    if (!existing) throw new AppError("NOT_FOUND");
    await tx.knowledgeItem.updateMany({ where: { id }, data: { status: "ARCHIVED" } });
    await audit(tx, ctx, "knowledge.archived", existing);
  });
}
