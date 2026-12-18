import { z } from "zod";
import type { AppointmentStatus, Prisma, RecordSource } from "@/generated/prisma/client";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { getWorkspaceTemplate } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

export type AppointmentItem = {
  id: string;
  contactId: string;
  contactName: string;
  service: string;
  preferredTimeText: string;
  status: AppointmentStatus;
  confirmedFor: Date | null;
  declineReason: string | null;
  source: RecordSource;
  decidedByName: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  /** WhatsApp: the 24-hour window would close before the team could confirm (agent writes to the CRM). */
  windowExpired: boolean;
  /** The number a Web Chat customer gave the agent for a call back (E.164); not a contact identity. */
  callbackPhone: string | null;
  /** The contact's own phone (E.164): the one they last wrote from, else the newest. */
  contactPhone: string | null;
};

const PAST_LIMIT = 50;
/** The contact's phone to call: the one they last wrote from, else the newest (outside `as const`: Prisma wants a mutable array). */
const PHONE_ORDER: Prisma.ContactIdentityOrderByWithRelationInput[] = [{ lastUsedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }];

const createInput = z.object({
  service: z.string().trim().min(1).max(120),
  preferredTimeText: z.string().trim().min(1).max(120),
  leadId: z.string().min(1).max(64).optional(),
  source: z.enum(["MANUAL", "AGENT"]).default("MANUAL"),
});
const confirmedForSchema = z.date().refine((d) => !Number.isNaN(d.getTime()));
const declineReasonSchema = z.string().trim().max(300).optional();

function parse<T>(schema: z.ZodType<T, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

/** The workspace context, provided its template has appointment requests (clinics); else FORBIDDEN. */
async function requireAppointmentsContext(headers: Headers): Promise<WorkspaceContext> {
  const ctx = await requireWorkspaceContext(headers);
  if (!templateAllowsAppointments(await getWorkspaceTemplate(ctx))) throw new AppError("FORBIDDEN");
  return ctx;
}

async function memberIdOf(tx: Tx, ctx: WorkspaceContext): Promise<string | undefined> {
  const member = await tx.member.findUnique({
    where: { organizationId_userId: { organizationId: ctx.workspaceId, userId: ctx.userId } },
    select: { id: true },
  });
  return member?.id;
}

/**
 * Records a customer's request for an appointment (from staff, or later from the agent).
 * It is only a request: a staff member confirms or declines it. The optional lead must be this customer's.
 */
export async function createAppointmentRequest(
  headers: Headers,
  contactId: string,
  input: { service: string; preferredTimeText: string; leadId?: string; source?: "MANUAL" | "AGENT" },
): Promise<{ requestId: string }> {
  requireId(contactId);
  const ctx = await requireAppointmentsContext(headers);
  const data = parse(createInput, input);

  return scopedDb(ctx).$transaction(async (tx) => {
    const contact = await tx.contact.findFirst({ where: { id: contactId }, select: { id: true } });
    if (!contact) throw new AppError("NOT_FOUND");
    if (data.leadId) {
      const lead = await tx.lead.findFirst({ where: { id: data.leadId, contactId }, select: { id: true } });
      if (!lead) throw new AppError("NOT_FOUND");
    }

    const created = await tx.appointmentRequest.create({
      data: {
        workspaceId: ctx.workspaceId,
        contactId,
        leadId: data.leadId,
        service: data.service,
        preferredTimeText: data.preferredTimeText,
        source: data.source,
      },
      select: { id: true },
    });
    await recordActivity(tx, {
      contactId,
      type: "APPOINTMENT_REQUESTED",
      actor: data.source === "AGENT" ? { type: "AI" } : { type: "USER", id: ctx.userId },
      data: { appointmentId: created.id },
    });
    return { requestId: created.id };
  });
}

/**
 * Records the appointment request the customer confirmed to the agent, inside the turn's transaction. The contact
 * row is locked first, so two turns of the same customer cannot both create one: one PENDING request per customer.
 * - none pending → created (source AGENT, linked to the open lead if any; no lead is opened for a clinic);
 * - an AGENT pending request → updated in place (a null callbackPhone keeps the stored one);
 * - a MANUAL (staff) pending request → never changed: `manual_pending`, and the caller hands over to staff.
 * Activity data: the request id (and `changed`), never the service, time text or phone.
 */
export async function recordAgentAppointmentInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    contactId: string;
    service: string;
    preferredTimeText: string;
    callbackPhone: string | null;
    windowExpired: boolean;
  },
): Promise<{ kind: "created" | "updated"; appointmentId: string } | { kind: "manual_pending" }> {
  await tx.$queryRaw`SELECT id FROM "contact" WHERE id = ${input.contactId} AND "workspaceId" = ${input.workspaceId} FOR UPDATE`;
  const pending = await tx.appointmentRequest.findFirst({
    where: { contactId: input.contactId, status: "PENDING" },
    orderBy: { createdAt: "desc" },
    select: { id: true, source: true },
  });
  if (pending && pending.source !== "AGENT") return { kind: "manual_pending" };

  if (pending) {
    await tx.appointmentRequest.update({
      where: { id: pending.id },
      data: {
        service: input.service,
        preferredTimeText: input.preferredTimeText,
        windowExpired: input.windowExpired,
        ...(input.callbackPhone ? { callbackPhone: input.callbackPhone } : {}),
      },
    });
    await recordActivity(tx, {
      contactId: input.contactId,
      type: "APPOINTMENT_REQUESTED",
      actor: { type: "AI" },
      data: { appointmentId: pending.id, changed: true },
    });
    return { kind: "updated", appointmentId: pending.id };
  }

  const lead = await tx.lead.findFirst({
    where: { contactId: input.contactId, status: { in: ["NEW", "QUALIFIED"] } },
    select: { id: true },
  });
  const created = await tx.appointmentRequest.create({
    data: {
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      leadId: lead?.id,
      service: input.service,
      preferredTimeText: input.preferredTimeText,
      callbackPhone: input.callbackPhone,
      windowExpired: input.windowExpired,
      source: "AGENT",
    },
    select: { id: true },
  });
  await recordActivity(tx, { contactId: input.contactId, type: "APPOINTMENT_REQUESTED", actor: { type: "AI" }, data: { appointmentId: created.id } });
  return { kind: "created", appointmentId: created.id };
}

/**
 * Moves a PENDING request to CONFIRMED/DECLINED. The status condition is part of the UPDATE itself, so
 * of two simultaneous decisions exactly one wins; the other (and any later one) gets CONFLICT.
 */
async function decide(
  headers: Headers,
  requestId: string,
  decision: { status: "CONFIRMED"; confirmedFor: Date } | { status: "DECLINED"; reason?: string },
): Promise<void> {
  requireId(requestId);
  const ctx = await requireAppointmentsContext(headers);

  await scopedDb(ctx).$transaction(async (tx) => {
    const request = await tx.appointmentRequest.findFirst({ where: { id: requestId }, select: { contactId: true } });
    if (!request) throw new AppError("NOT_FOUND");

    const { count } = await tx.appointmentRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: {
        status: decision.status,
        confirmedFor: decision.status === "CONFIRMED" ? decision.confirmedFor : null,
        declineReason: decision.status === "DECLINED" ? decision.reason || null : null,
        decidedByMemberId: await memberIdOf(tx, ctx),
        decidedAt: new Date(),
      },
    });
    if (count === 0) throw new AppError("CONFLICT");

    await recordActivity(tx, {
      contactId: request.contactId,
      type: decision.status === "CONFIRMED" ? "APPOINTMENT_CONFIRMED" : "APPOINTMENT_DECLINED",
      actor: { type: "USER", id: ctx.userId },
      data:
        decision.status === "CONFIRMED"
          ? { appointmentId: requestId, confirmedFor: decision.confirmedFor.toISOString() }
          : { appointmentId: requestId },
    });
  });
}

/** Confirms a pending request for a specific date and time. Already decided → CONFLICT. */
export async function confirmAppointment(headers: Headers, requestId: string, confirmedFor: Date): Promise<void> {
  const when = parse(confirmedForSchema, confirmedFor);
  await decide(headers, requestId, { status: "CONFIRMED", confirmedFor: when });
}

/** Declines a pending request, with an optional reason. Already decided → CONFLICT. */
export async function declineAppointment(headers: Headers, requestId: string, reason?: string): Promise<void> {
  const why = parse(declineReasonSchema, reason);
  await decide(headers, requestId, { status: "DECLINED", reason: why });
}

/**
 * The appointments screen: pending requests (oldest first, they are waiting), confirmed upcoming ones
 * (soonest first), and the latest 50 past ones (confirmed in the past, declined, cancelled).
 */
export async function listAppointmentRequests(
  headers: Headers,
): Promise<{ pending: AppointmentItem[]; upcoming: AppointmentItem[]; past: AppointmentItem[] }> {
  const ctx = await requireAppointmentsContext(headers);
  const db = scopedDb(ctx);
  const now = new Date();
  const select = {
    id: true,
    contactId: true,
    service: true,
    preferredTimeText: true,
    status: true,
    confirmedFor: true,
    declineReason: true,
    source: true,
    decidedAt: true,
    createdAt: true,
    windowExpired: true,
    callbackPhone: true,
    contact: {
      select: {
        displayName: true,
        identities: {
          where: { kind: "PHONE" },
          orderBy: PHONE_ORDER,
          take: 1,
          select: { value: true },
        },
      },
    },
    decidedBy: { select: { user: { select: { name: true } } } },
  } as const;

  const [pending, upcoming, past] = await Promise.all([
    db.appointmentRequest.findMany({
      where: { status: "PENDING" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select,
    }),
    db.appointmentRequest.findMany({
      where: { status: "CONFIRMED", confirmedFor: { gte: now } },
      orderBy: [{ confirmedFor: "asc" }, { id: "asc" }],
      select,
    }),
    db.appointmentRequest.findMany({
      where: {
        OR: [{ status: "CONFIRMED", confirmedFor: { lt: now } }, { status: { in: ["DECLINED", "CANCELLED"] } }],
      },
      orderBy: [{ decidedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      take: PAST_LIMIT,
      select,
    }),
  ]);

  const toItem = (r: (typeof pending)[number]): AppointmentItem => ({
    id: r.id,
    contactId: r.contactId,
    contactName: r.contact.displayName,
    service: r.service,
    preferredTimeText: r.preferredTimeText,
    status: r.status,
    confirmedFor: r.confirmedFor,
    declineReason: r.declineReason,
    source: r.source,
    decidedByName: r.decidedBy?.user.name ?? null,
    decidedAt: r.decidedAt,
    createdAt: r.createdAt,
    windowExpired: r.windowExpired,
    callbackPhone: r.callbackPhone,
    contactPhone: r.contact.identities[0]?.value ?? null,
  });
  return { pending: pending.map(toItem), upcoming: upcoming.map(toItem), past: past.map(toItem) };
}
