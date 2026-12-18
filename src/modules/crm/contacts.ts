import { z } from "zod";
import {
  Prisma,
  type AppointmentStatus,
  type IdentityKind,
  type IdentitySource,
  type LeadStatus,
  type RecordSource,
} from "@/generated/prisma/client";
import { activityOf, recordActivity, type ActivityEntry, type Tx } from "@/modules/crm/activity";
import { currentConsent, recordConsentInTx, type CurrentConsent } from "@/modules/crm/consent";
import { requireId } from "@/modules/crm/ids";
import { normalizeEmail, normalizePhone, normalizeQuery, toSearchText } from "@/modules/crm/normalize";
import { startOfNextDayIn } from "@/modules/crm/time";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// ───────────────────────────── Types ─────────────────────────────

export type ContactListItem = {
  id: string;
  displayName: string;
  primaryPhone: string | null;
  email: string | null;
  assigneeName: string | null;
  leadStatus: LeadStatus | null; // status of the current (open) lead, else of the latest closed one
  lead: { title: string; status: LeadStatus; valueAmount: string | null; currency: string } | null;
  nextStepText: string | null;
  nextStepDueAt: Date | null;
  lastActivityAt: Date;
  awaitingReply: boolean; // the customer's last message has no reply yet
  needsHuman: boolean; // the agent handed the conversation to a person
  webVisitor: boolean; // came through Web Chat and has no phone/email yet (unverified)
};

export type ContactList = {
  items: ContactListItem[];
  nextCursor: string | null;
  counts: Record<LeadStatus, number>;
  dueTodayCount: number;
  awaitingReplyCount: number; // customers with a conversation awaiting a reply
  needsHumanCount: number; // customers with a conversation that needs a person
  attentionCount: number; // customers awaiting a reply or needing a person (the tab title)
  totalCount: number; // all customers of the workspace
  dueBefore: Date; // "due today" = next step due before this instant (start of tomorrow in timeZone)
  timeZone: string; // the workspace time zone, for showing dates
};

export type ContactDetail = {
  id: string;
  displayName: string;
  primaryPhone: string | null;
  email: string | null;
  preferredLocale: string | null;
  identities: Array<{ id: string; kind: IdentityKind; value: string; verified: boolean; source: IdentitySource }>;
  assignee: { memberId: string; name: string } | null;
  nextStep: { text: string; dueAt: Date } | null;
  lead: {
    id: string;
    status: LeadStatus;
    title: string;
    valueAmount: string | null; // decimal as text, to keep precision
    currency: string;
    expectedCloseAt: Date | null;
    lostReason: string | null;
    details: unknown;
    closedAt: Date | null;
    createdAt: Date;
  } | null;
  latestAppointment: {
    id: string;
    service: string;
    preferredTimeText: string;
    status: AppointmentStatus;
    source: RecordSource;
    confirmedFor: Date | null;
    createdAt: Date;
  } | null;
  consent: CurrentConsent;
  notes: Array<{ id: string; body: string; authorMemberId: string | null; authorName: string | null; createdAt: Date; updatedAt: Date }>;
  activity: ActivityEntry[];
  webVisitor: boolean;
  lastActivityAt: Date;
  createdAt: Date;
};

// ───────────────────────────── Validation ─────────────────────────────

const displayName = z.string().trim().min(1).max(120);
/** Raw phone/email as typed; "" or null means "none". Normalized after parsing. */
const optionalRaw = z.string().max(254).nullish();

const createInput = z.object({
  displayName,
  phone: optionalRaw,
  email: optionalRaw,
  marketingConsent: z.boolean().optional(),
});

const updateInput = z.object({
  displayName: displayName.optional(),
  phone: optionalRaw,
  email: optionalRaw,
  preferredLocale: z.enum(["ar", "en"]).nullish(),
});

const nextStepInput = z.object({
  text: z.string().trim().min(1).max(200),
  dueAt: z.date().refine((d) => !Number.isNaN(d.getTime())),
});

const OPEN_STATUSES: LeadStatus[] = ["NEW", "QUALIFIED"];
const LEAD_STATUSES: LeadStatus[] = ["NEW", "QUALIFIED", "CONVERTED", "LOST"];
const PAGE_DEFAULT = 50;
const PAGE_MAX = 100;
const SEARCH_MAX_CHARS = 100;
const SEARCH_MAX_WORDS = 5;

// ───────────────────────────── Helpers ─────────────────────────────

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

/** undefined = not given; null = remove; string = normalized value. Invalid → VALIDATION. */
function normalizedPhone(raw: string | null | undefined, country: string): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || !raw.trim()) return null;
  const value = normalizePhone(raw, country);
  if (!value) throw new AppError("VALIDATION");
  return value;
}

function normalizedEmail(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || !raw.trim()) return null;
  const value = normalizeEmail(raw);
  if (!value) throw new AppError("VALIDATION");
  return value;
}

async function workspaceSettings(ctx: WorkspaceContext) {
  return scopedDb(ctx).organization.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { country: true, timezone: true },
  });
}

/** A Web Chat visitor not yet identified by phone or email. */
export function isWebVisitor(identityKinds: IdentityKind[]): boolean {
  return identityKinds.includes("WEB_VISITOR") && !identityKinds.includes("PHONE") && !identityKinds.includes("EMAIL");
}

export const awaitingReplyWhere: Prisma.ContactWhereInput = { conversations: { some: { awaitingReply: true } } };
export const needsHumanWhere: Prisma.ContactWhereInput = { conversations: { some: { needsHuman: true } } };
export const attentionWhere: Prisma.ContactWhereInput = {
  conversations: { some: { OR: [{ awaitingReply: true }, { needsHuman: true }] } },
};

/** "Due today" = a next step due before tomorrow starts in the workspace zone (overdue included). */
export const dueTodayWhere = (dueBefore: Date): Prisma.ContactWhereInput => ({ nextStepDueAt: { lt: dueBefore } });

const actorOf = (ctx: WorkspaceContext) => ({ type: "USER" as const, id: ctx.userId });

/** The contact (in ctx's workspace) or NOT_FOUND. */
async function requireContact(tx: Tx, contactId: string) {
  const contact = await tx.contact.findFirst({
    where: { id: contactId },
    select: { id: true, displayName: true, primaryPhone: true, email: true, assigneeMemberId: true, nextStepText: true },
  });
  if (!contact) throw new AppError("NOT_FOUND");
  return contact;
}

/**
 * Binds `value` to the contact as a MANUAL identity. If another contact already has it → CONFLICT whose
 * message is that contact's id (the UI links to it). Already on this contact (any source) → kept as is.
 */
async function claimIdentity(tx: Tx, ctx: WorkspaceContext, contactId: string, kind: IdentityKind, value: string) {
  const existing = await tx.contactIdentity.findFirst({ where: { kind, value }, select: { contactId: true } });
  if (existing && existing.contactId !== contactId) throw new AppError("CONFLICT", existing.contactId);
  if (!existing) {
    await tx.contactIdentity.create({
      data: { workspaceId: ctx.workspaceId, contactId, kind, value, source: "MANUAL" },
    });
  }
}

/** Removes the contact's MANUAL identities of `kind` other than `keep`. */
async function dropManualIdentities(tx: Tx, contactId: string, kind: IdentityKind, keep: string | null) {
  await tx.contactIdentity.deleteMany({
    where: { contactId, kind, source: "MANUAL", ...(keep ? { value: { not: keep } } : {}) },
  });
}

/**
 * Runs a write; when two requests race for the same phone/email, the loser hits the unique index (P2002)
 * instead of our check. Turn that into the same CONFLICT (with the winner's id) as the normal path.
 */
async function withIdentityRace<T>(
  ctx: WorkspaceContext,
  identities: Array<{ kind: IdentityKind; value: string | null | undefined }>,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    for (const { kind, value } of identities) {
      if (!value) continue;
      const owner = await scopedDb(ctx).contactIdentity.findFirst({ where: { kind, value }, select: { contactId: true } });
      if (owner) throw new AppError("CONFLICT", owner.contactId);
    }
    throw error;
  }
}

// ───────────────────────────── Commands ─────────────────────────────

/** Adds a customer. Phone/email are normalized; a phone or email that another customer has → CONFLICT. */
export async function createContact(
  headers: Headers,
  input: { displayName: string; phone?: string | null; email?: string | null; marketingConsent?: boolean },
): Promise<{ contactId: string }> {
  const ctx = await requireWorkspaceContext(headers);
  const data = parse(createInput, input);
  const { country } = await workspaceSettings(ctx);
  const phone = normalizedPhone(data.phone, country) ?? null;
  const email = normalizedEmail(data.email) ?? null;

  const identities = [
    { kind: "PHONE" as const, value: phone },
    { kind: "EMAIL" as const, value: email },
  ];
  return withIdentityRace(ctx, identities, () =>
    scopedDb(ctx).$transaction(async (tx) => {
      // No "already exists?" read: the unique identity index is the single judge. A duplicate fails the
      // insert (P2002), the whole transaction rolls back, and withIdentityRace turns it into CONFLICT.
      const contact = await tx.contact.create({
        data: {
          workspaceId: ctx.workspaceId,
          displayName: data.displayName,
          primaryPhone: phone,
          email,
          searchText: toSearchText(data.displayName, phone, email),
        },
        select: { id: true },
      });
      for (const { kind, value } of identities) {
        if (!value) continue;
        await tx.contactIdentity.create({
          data: { workspaceId: ctx.workspaceId, contactId: contact.id, kind, value, source: "MANUAL" },
        });
      }
      await recordActivity(tx, { contactId: contact.id, type: "CONTACT_CREATED", actor: actorOf(ctx) });
      if (data.marketingConsent) await recordConsentInTx(tx, ctx, contact.id, "GRANTED", "MANUAL");
      return { contactId: contact.id };
    }),
  );
}

/** Edits a customer. Same normalization and duplicate rules as createContact; null removes phone/email. */
export async function updateContact(
  headers: Headers,
  contactId: string,
  input: { displayName?: string; phone?: string | null; email?: string | null; preferredLocale?: "ar" | "en" | null },
): Promise<void> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const data = parse(updateInput, input);
  const { country } = await workspaceSettings(ctx);
  const phone = normalizedPhone(data.phone, country);
  const email = normalizedEmail(data.email);

  await withIdentityRace(
    ctx,
    [
      { kind: "PHONE", value: phone },
      { kind: "EMAIL", value: email },
    ],
    () =>
      scopedDb(ctx).$transaction(async (tx) => {
        const current = await requireContact(tx, contactId);
        const changed: string[] = [];
        const patch: Prisma.ContactUpdateInput = {};

        if (data.displayName !== undefined && data.displayName !== current.displayName) {
          patch.displayName = data.displayName;
          changed.push("displayName");
        }
        if (phone !== undefined && phone !== current.primaryPhone) {
          if (phone) await claimIdentity(tx, ctx, contactId, "PHONE", phone);
          await dropManualIdentities(tx, contactId, "PHONE", phone);
          patch.primaryPhone = phone;
          changed.push("phone");
        }
        if (email !== undefined && email !== current.email) {
          if (email) await claimIdentity(tx, ctx, contactId, "EMAIL", email);
          await dropManualIdentities(tx, contactId, "EMAIL", email);
          patch.email = email;
          changed.push("email");
        }
        if (data.preferredLocale !== undefined) {
          patch.preferredLocale = data.preferredLocale;
          changed.push("preferredLocale");
        }
        if (changed.length === 0) return;

        const next = {
          displayName: (patch.displayName as string | undefined) ?? current.displayName,
          phone: phone === undefined ? current.primaryPhone : phone,
          email: email === undefined ? current.email : email,
        };
        patch.searchText = toSearchText(next.displayName, next.phone, next.email);
        await tx.contact.update({ where: { id: contactId }, data: patch });
        await recordActivity(tx, {
          contactId,
          type: "CONTACT_UPDATED",
          actor: actorOf(ctx),
          data: { changed: changed.join(",") },
        });
      }),
  );
}

/** Sets (or clears, with null) the staff member responsible for a customer. Not a current member → NOT_FOUND. */
export async function setAssignee(headers: Headers, contactId: string, memberId: string | null): Promise<void> {
  requireId(contactId);
  if (memberId !== null) requireId(memberId);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const current = await requireContact(tx, contactId);
    if (memberId !== null) {
      const member = await tx.member.findFirst({
        where: { id: memberId, organizationId: ctx.workspaceId },
        select: { id: true },
      });
      if (!member) throw new AppError("NOT_FOUND");
    }
    if (current.assigneeMemberId === memberId) return;

    await tx.contact.update({ where: { id: contactId }, data: { assigneeMemberId: memberId } as Prisma.ContactUncheckedUpdateInput });
    await recordActivity(tx, { contactId, type: "ASSIGNEE_CHANGED", actor: actorOf(ctx), data: { memberId } });
  });
}

/** Sets the reminder ("next step") of a customer. */
export async function setNextStep(headers: Headers, contactId: string, input: { text: string; dueAt: Date }): Promise<void> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const data = parse(nextStepInput, input);
  await scopedDb(ctx).$transaction(async (tx) => {
    await requireContact(tx, contactId);
    await tx.contact.update({ where: { id: contactId }, data: { nextStepText: data.text, nextStepDueAt: data.dueAt } });
    await recordActivity(tx, {
      contactId,
      type: "NEXT_STEP_SET",
      actor: actorOf(ctx),
      data: { dueAt: data.dueAt.toISOString() },
    });
  });
}

/**
 * Marks the reminder done. No reminder set → CONFLICT. The "is there a reminder" condition is part of the
 * UPDATE itself, so of two simultaneous completions exactly one wins and only one is logged.
 */
export async function completeNextStep(headers: Headers, contactId: string): Promise<void> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    await requireContact(tx, contactId);
    const { count } = await tx.contact.updateMany({
      where: { id: contactId, nextStepText: { not: null } },
      data: { nextStepText: null, nextStepDueAt: null },
    });
    if (count === 0) throw new AppError("CONFLICT");
    await recordActivity(tx, { contactId, type: "NEXT_STEP_DONE", actor: actorOf(ctx) });
  });
}

// ───────────────────────────── Queries ─────────────────────────────

/** Contacts whose current lead has this status (an open lead always wins over closed ones). */
function leadStatusWhere(status: LeadStatus): Prisma.ContactWhereInput {
  if (OPEN_STATUSES.includes(status)) return { leads: { some: { status } } };
  return { AND: [{ leads: { some: { status } } }, { leads: { none: { status: { in: OPEN_STATUSES } } } }] };
}

/**
 * Search words → conditions on the folded searchText. A query that is only a phone number matches its digits.
 * Only the first SEARCH_MAX_CHARS characters and SEARCH_MAX_WORDS words count (q comes from the URL).
 */
/** Search conditions on a contact (name or phone), shared by the customers list and the inbox. */
export function searchWhere(q: string | undefined): Prisma.ContactWhereInput[] {
  const folded = normalizeQuery(typeof q === "string" ? q.slice(0, SEARCH_MAX_CHARS) : "");
  if (!folded) return [];
  if (/^[\d\s+\-().]+$/.test(folded)) {
    const digits = folded.replace(/\D/g, "");
    return digits ? [{ searchText: { contains: digits } }] : [];
  }
  return folded
    .split(" ")
    .map((word) => word.replace(/^\+/, ""))
    .filter(Boolean)
    .slice(0, SEARCH_MAX_WORDS)
    .map((word) => ({ searchText: { contains: word } }));
}

/**
 * The customers list: newest activity first, 50 per page (cursor = last item's id), with search,
 * lead-status and "due today" filters (today in the workspace time zone; overdue included).
 * counts / dueTodayCount cover the whole workspace (they label the filters).
 */
export async function listContacts(
  headers: Headers,
  opts: { q?: string; leadStatus?: LeadStatus; dueToday?: boolean; awaitingReply?: boolean; needsHuman?: boolean; cursor?: string; take?: number },
): Promise<ContactList> {
  if (opts.cursor !== undefined) requireId(opts.cursor);
  if (opts.awaitingReply !== undefined && typeof opts.awaitingReply !== "boolean") throw new AppError("VALIDATION");
  if (opts.needsHuman !== undefined && typeof opts.needsHuman !== "boolean") throw new AppError("VALIDATION");
  if (opts.leadStatus !== undefined && !LEAD_STATUSES.includes(opts.leadStatus)) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const { timezone } = await workspaceSettings(ctx);
  const dueBefore = startOfNextDayIn(timezone);
  const dueWhere = dueTodayWhere(dueBefore);
  const take = Math.min(Math.max(opts.take ?? PAGE_DEFAULT, 1), PAGE_MAX);

  const where: Prisma.ContactWhereInput = {
    AND: [
      ...searchWhere(opts.q),
      ...(opts.leadStatus ? [leadStatusWhere(opts.leadStatus)] : []),
      ...(opts.dueToday ? [dueWhere] : []),
      ...(opts.awaitingReply ? [awaitingReplyWhere] : []),
      ...(opts.needsHuman ? [needsHumanWhere] : []),
    ],
  };

  const [rows, dueTodayCount, awaitingReplyCount, needsHumanCount, attentionCount, totalCount, ...statusCounts] = await Promise.all([
    db.contact.findMany({
      where,
      orderBy: [{ lastActivityAt: "desc" }, { id: "desc" }],
      take: take + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        displayName: true,
        primaryPhone: true,
        email: true,
        nextStepText: true,
        nextStepDueAt: true,
        lastActivityAt: true,
        assignee: { select: { user: { select: { name: true } } } },
        leads: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { status: true, title: true, valueAmount: true, currency: true },
        },
        conversations: {
          where: { OR: [{ awaitingReply: true }, { needsHuman: true }] },
          select: { awaitingReply: true, needsHuman: true },
        },
        identities: { select: { kind: true } },
      },
    }),
    db.contact.count({ where: dueWhere }),
    db.contact.count({ where: awaitingReplyWhere }),
    db.contact.count({ where: needsHumanWhere }),
    db.contact.count({ where: attentionWhere }),
    db.contact.count(),
    ...LEAD_STATUSES.map((status) => db.contact.count({ where: leadStatusWhere(status) })),
  ]);

  const page = rows.slice(0, take);
  return {
    items: page.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      primaryPhone: r.primaryPhone,
      email: r.email,
      assigneeName: r.assignee?.user.name ?? null,
      leadStatus: r.leads[0]?.status ?? null,
      lead: r.leads[0]
        ? {
            title: r.leads[0].title,
            status: r.leads[0].status,
            valueAmount: r.leads[0].valueAmount?.toString() ?? null,
            currency: r.leads[0].currency,
          }
        : null,
      nextStepText: r.nextStepText,
      nextStepDueAt: r.nextStepDueAt,
      lastActivityAt: r.lastActivityAt,
      awaitingReply: r.conversations.some((c) => c.awaitingReply),
      needsHuman: r.conversations.some((c) => c.needsHuman),
      webVisitor: isWebVisitor(r.identities.map((i) => i.kind)),
    })),
    nextCursor: rows.length > take ? page[page.length - 1].id : null,
    counts: Object.fromEntries(LEAD_STATUSES.map((s, i) => [s, statusCounts[i]])) as Record<LeadStatus, number>,
    dueTodayCount,
    awaitingReplyCount,
    needsHumanCount,
    attentionCount,
    totalCount,
    dueBefore,
    timeZone: timezone,
  };
}

/** Everything the customer page shows. Another workspace's contact → NOT_FOUND. */
export async function getContact(headers: Headers, contactId: string): Promise<ContactDetail> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const row = await db.contact.findFirst({
    where: { id: contactId },
    include: {
      identities: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      assignee: { select: { id: true, user: { select: { name: true } } } },
      leads: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
      appointments: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
      notes: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: { author: { select: { user: { select: { name: true } } } } },
      },
    },
  });
  if (!row) throw new AppError("NOT_FOUND");

  const [consent, activity] = await Promise.all([currentConsent(ctx, contactId), activityOf(ctx, contactId, { take: 30 })]);
  const lead = row.leads[0];
  const appointment = row.appointments[0];

  return {
    id: row.id,
    displayName: row.displayName,
    primaryPhone: row.primaryPhone,
    email: row.email,
    preferredLocale: row.preferredLocale,
    identities: row.identities.map((i) => ({ id: i.id, kind: i.kind, value: i.value, verified: i.verified, source: i.source })),
    assignee: row.assignee ? { memberId: row.assignee.id, name: row.assignee.user.name } : null,
    nextStep: row.nextStepText && row.nextStepDueAt ? { text: row.nextStepText, dueAt: row.nextStepDueAt } : null,
    lead: lead
      ? {
          id: lead.id,
          status: lead.status,
          title: lead.title,
          valueAmount: lead.valueAmount?.toString() ?? null,
          currency: lead.currency,
          expectedCloseAt: lead.expectedCloseAt,
          lostReason: lead.lostReason,
          details: lead.details,
          closedAt: lead.closedAt,
          createdAt: lead.createdAt,
        }
      : null,
    latestAppointment: appointment
      ? {
          id: appointment.id,
          service: appointment.service,
          preferredTimeText: appointment.preferredTimeText,
          status: appointment.status,
          source: appointment.source,
          confirmedFor: appointment.confirmedFor,
          createdAt: appointment.createdAt,
        }
      : null,
    consent,
    notes: row.notes.map((n) => ({
      id: n.id,
      body: n.body,
      authorMemberId: n.authorMemberId,
      authorName: n.author?.user.name ?? null,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    })),
    activity,
    webVisitor: isWebVisitor(row.identities.map((i) => i.kind)),
    lastActivityAt: row.lastActivityAt,
    createdAt: row.createdAt,
  };
}
