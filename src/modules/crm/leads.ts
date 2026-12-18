import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type LeadStatus } from "@/generated/prisma/client";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { currencyForCountry, factsInputSchema } from "@/modules/crm/templates";
import { getWorkspaceTemplate } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

/** One "what we know" fact with where it came from (spec 5.3). */
export type Fact = {
  value: string | number;
  source: "STAFF" | "AGENT";
  by?: string; // memberId, for STAFF
  ref?: string; // e.g. conversationId, for AGENT
  at: string; // ISO time
};
export type LeadDetails = Record<string, Fact>;
export type FactSource = { type: "STAFF" } | { type: "AGENT"; ref?: string };

const OPEN: readonly LeadStatus[] = ["NEW", "QUALIFIED"];
const isOpen = (status: LeadStatus) => OPEN.includes(status);

const money = z.number().finite().nonnegative().max(9_999_999_999.99).transform((v) => Math.round(v * 100) / 100);
const title = z.string().trim().min(1).max(120);
const validDate = z.date().refine((d) => !Number.isNaN(d.getTime()));

const openInput = z.object({ title, valueAmount: money.optional(), expectedCloseAt: validDate.optional() });
const updateInput = z.object({
  title: title.optional(),
  valueAmount: money.nullish(),
  expectedCloseAt: validDate.nullish(),
});
const lostReason = z.string().trim().min(1).max(300);
const leadStatus = z.enum(["NEW", "QUALIFIED", "CONVERTED", "LOST"]);

function parse<T>(schema: z.ZodType<T, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

const actorOf = (ctx: WorkspaceContext) => ({ type: "USER" as const, id: ctx.userId });

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/**
 * Locks the lead row for the rest of the transaction (so concurrent status/details changes are applied
 * one after another, not lost) and returns it. Another workspace's lead → NOT_FOUND.
 */
async function lockLead(tx: Tx, workspaceId: string, leadId: string) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "lead" WHERE id = ${leadId} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
  if (locked.length === 0) throw new AppError("NOT_FOUND");
  return tx.lead.findFirstOrThrow({
    where: { id: leadId },
    select: { id: true, contactId: true, status: true, title: true, valueAmount: true, expectedCloseAt: true, details: true },
  });
}

/**
 * Opens a lead (interest) for a customer. Currency comes from the workspace country.
 * A customer already with an open lead → CONFLICT (also when two requests race: the partial unique index decides).
 */
export async function openLead(
  headers: Headers,
  contactId: string,
  input: { title: string; valueAmount?: number; expectedCloseAt?: Date },
): Promise<{ leadId: string }> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const data = parse(openInput, input);
  const db = scopedDb(ctx);
  const { country } = await db.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId }, select: { country: true } });

  try {
    return await db.$transaction(async (tx) => {
      const contact = await tx.contact.findFirst({ where: { id: contactId }, select: { id: true } });
      if (!contact) throw new AppError("NOT_FOUND");
      // No "already open?" read here: the partial unique index is the single judge, so the
      // sequential and the concurrent case take the same path (P2002 → CONFLICT below).

      const lead = await tx.lead.create({
        data: {
          workspaceId: ctx.workspaceId,
          contactId,
          title: data.title,
          valueAmount: data.valueAmount,
          expectedCloseAt: data.expectedCloseAt,
          currency: currencyForCountry(country),
        },
        select: { id: true },
      });
      await recordActivity(tx, { contactId, type: "LEAD_OPENED", actor: actorOf(ctx), data: { leadId: lead.id } });
      return { leadId: lead.id };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("CONFLICT");
    throw error;
  }
}

/**
 * Edits title, value and expected close date. A value change is logged as LEAD_VALUE_CHANGED;
 * title/close-date changes as LEAD_UPDATED with the changed keys. Never the values themselves.
 */
export async function updateLead(
  headers: Headers,
  leadId: string,
  input: { title?: string; valueAmount?: number | null; expectedCloseAt?: Date | null },
): Promise<void> {
  requireId(leadId);
  const ctx = await requireWorkspaceContext(headers);
  const data = parse(updateInput, input);
  await scopedDb(ctx).$transaction(async (tx) => {
    const lead = await lockLead(tx, ctx.workspaceId, leadId);
    await tx.lead.update({
      where: { id: leadId },
      data: { title: data.title, valueAmount: data.valueAmount, expectedCloseAt: data.expectedCloseAt },
    });
    const before = lead.valueAmount?.toNumber() ?? null;
    if (data.valueAmount !== undefined && data.valueAmount !== before) {
      await recordActivity(tx, { contactId: lead.contactId, type: "LEAD_VALUE_CHANGED", actor: actorOf(ctx), data: { leadId } });
    }
    const changed: string[] = [];
    if (data.expectedCloseAt !== undefined && (data.expectedCloseAt?.getTime() ?? null) !== (lead.expectedCloseAt?.getTime() ?? null)) {
      changed.push("expectedCloseAt");
    }
    if (data.title !== undefined && data.title !== lead.title) changed.push("title");
    if (changed.length > 0) {
      await recordActivity(tx, { contactId: lead.contactId, type: "LEAD_UPDATED", actor: actorOf(ctx), data: { leadId, changed: changed.join(",") } });
    }
  });
}

/**
 * Moves a lead through NEW → QUALIFIED → CONVERTED | LOST. LOST needs a reason (else VALIDATION).
 * Closing sets closedAt; a closed lead never changes again (CONFLICT): open a new one instead.
 */
export async function setLeadStatus(headers: Headers, leadId: string, status: LeadStatus, reason?: string): Promise<void> {
  requireId(leadId);
  parse(leadStatus, status);
  const ctx = await requireWorkspaceContext(headers);
  const lostReasonValue = status === "LOST" ? parse(lostReason, reason ?? "") : null;

  await scopedDb(ctx).$transaction(async (tx) => {
    const lead = await lockLead(tx, ctx.workspaceId, leadId);
    if (lead.status === status) return;
    if (!isOpen(lead.status)) throw new AppError("CONFLICT");

    await tx.lead.update({
      where: { id: leadId },
      data: { status, lostReason: lostReasonValue, closedAt: isOpen(status) ? null : new Date() },
    });
    await recordActivity(tx, {
      contactId: lead.contactId,
      type: "LEAD_STATUS_CHANGED",
      actor: actorOf(ctx),
      data: { leadId, from: lead.status, to: status },
    });
  });
}

/**
 * Updates "what we know" facts of a lead. Keys and values are validated against the workspace template
 * (unknown or other-template keys → VALIDATION, nothing changes); null removes a fact.
 * Staff edits always win; the agent never overwrites a fact a staff member entered.
 */
export async function updateLeadDetails(
  headers: Headers,
  leadId: string,
  facts: Record<string, string | number | null>,
  source: FactSource,
): Promise<void> {
  requireId(leadId);
  const ctx = await requireWorkspaceContext(headers);
  const template = await getWorkspaceTemplate(ctx);
  const updates = parse(factsInputSchema(template), facts) as Record<string, string | number | null | undefined>;

  await scopedDb(ctx).$transaction(async (tx) => {
    const member =
      source.type === "STAFF"
        ? await tx.member.findUnique({
            where: { organizationId_userId: { organizationId: ctx.workspaceId, userId: ctx.userId } },
            select: { id: true },
          })
        : null;
    await applyLeadDetailsInTx(tx, ctx.workspaceId, leadId, updates, source, source.type === "STAFF" ? actorOf(ctx) : { type: "AI" }, member?.id);
  });
}

/**
 * Applies already-checked fact updates to a lead inside the caller's transaction (locks the lead row) and returns
 * the changed keys. Staff edits always win: an AGENT update never touches a STAFF fact. null removes a fact.
 * One DETAILS_UPDATED activity (keys only) when anything changed.
 */
export async function applyLeadDetailsInTx(
  tx: Tx,
  workspaceId: string,
  leadId: string,
  updates: Record<string, string | number | null | undefined>,
  source: FactSource,
  actor: { type: "USER"; id: string } | { type: "AI" },
  memberId?: string,
): Promise<string[]> {
  const lead = await lockLead(tx, workspaceId, leadId);
  const details = { ...((lead.details ?? {}) as LeadDetails) };
  const at = new Date().toISOString();
  const changed: string[] = [];

  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    const current = details[key];
    if (source.type === "AGENT" && current?.source === "STAFF") continue;
    if (value === null) {
      if (!current) continue;
      delete details[key];
    } else {
      if (current?.value === value && current.source === (source.type === "STAFF" ? "STAFF" : "AGENT")) continue;
      details[key] =
        source.type === "STAFF"
          ? { value, source: "STAFF", ...(memberId ? { by: memberId } : {}), at }
          : { value, source: "AGENT", ...(source.ref ? { ref: source.ref } : {}), at };
    }
    changed.push(key);
  }
  if (changed.length === 0) return changed;

  changed.sort();
  await tx.lead.update({ where: { id: leadId }, data: { details: details as Prisma.InputJsonValue } });
  await recordActivity(tx, { contactId: lead.contactId, type: "DETAILS_UPDATED", actor, data: { leadId, keys: changed.join(",") } });
  return changed;
}

/**
 * The customer's open lead for the agent, opening one (activity LEAD_OPENED, actor AI) when there is none.
 * One statement with ON CONFLICT DO NOTHING: a lead opened meanwhile by another conversation is simply used.
 * A unique violation would abort the caller's whole transaction (and the agent's reply with it), so it must
 * never be raised here.
 */
export async function openLeadForAgentInTx(
  tx: Tx,
  input: { workspaceId: string; contactId: string; title: string },
): Promise<{ leadId: string; opened: boolean }> {
  const { country } = await tx.organization.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { country: true } });
  const inserted = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "lead" ("id", "workspaceId", "contactId", "title", "currency", "updatedAt")
    VALUES (${randomUUID()}, ${input.workspaceId}, ${input.contactId}, ${input.title}, ${currencyForCountry(country)}, now())
    ON CONFLICT ("workspaceId", "contactId") WHERE "status" IN ('NEW', 'QUALIFIED') DO NOTHING
    RETURNING "id"`;
  if (inserted.length > 0) {
    await recordActivity(tx, { contactId: input.contactId, type: "LEAD_OPENED", actor: { type: "AI" }, data: { leadId: inserted[0].id } });
    return { leadId: inserted[0].id, opened: true };
  }
  const open = await tx.lead.findFirstOrThrow({
    where: { contactId: input.contactId, status: { in: [...OPEN] } },
    select: { id: true },
  });
  return { leadId: open.id, opened: false };
}
