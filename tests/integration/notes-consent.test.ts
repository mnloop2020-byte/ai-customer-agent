import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listActivity } from "@/modules/crm/activity";
import { currentConsent, recordConsent } from "@/modules/crm/consent";
import { createContact, getContact } from "@/modules/crm/contacts";
import { addNote, deleteNote, editNote } from "@/modules/crm/notes";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember, removeMember, listMembers } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function team(prefix: string) {
  const owner = await signUpVerified(`owner@${prefix}.com`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `${prefix} ws`, template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);

  const staff = [];
  for (const name of ["أحمد", "نورة"]) {
    const email = `${name === "أحمد" ? "ahmad" : "noura"}@${prefix}.com`;
    const s = await signUpVerified(email, undefined, name);
    const { invitationId } = await inviteMember(owner.headers, { email });
    await acceptInvitation(s.headers, invitationId);
    staff.push({ ...s, email });
  }
  const { contactId } = await createContact(owner.headers, { displayName: "سارة" });
  return { owner: owner.headers, ctx, ahmad: staff[0], noura: staff[1], contactId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("team notes", () => {
  test("anyone adds; only the author edits; the author or the owner deletes", async () => {
    const t = await team("x");
    const { noteId } = await addNote(t.ahmad.headers, t.contactId, "  تفضّل الاتصال بعد العصر  ");

    let detail = await getContact(t.owner, t.contactId);
    expect(detail.notes).toEqual([expect.objectContaining({ id: noteId, body: "تفضّل الاتصال بعد العصر", authorName: "أحمد" })]);

    await expectAppError(editNote(t.noura.headers, noteId, "تعديل"), "FORBIDDEN");
    await expectAppError(editNote(t.owner, noteId, "تعديل"), "FORBIDDEN");
    await editNote(t.ahmad.headers, noteId, "تفضّل الاتصال صباحاً");
    detail = await getContact(t.owner, t.contactId);
    expect(detail.notes[0].body).toBe("تفضّل الاتصال صباحاً");

    await expectAppError(deleteNote(t.noura.headers, noteId), "FORBIDDEN");
    await deleteNote(t.owner, noteId);
    expect((await getContact(t.owner, t.contactId)).notes).toEqual([]);

    const { noteId: own } = await addNote(t.noura.headers, t.contactId, "ملاحظتي");
    await deleteNote(t.noura.headers, own);
    expect(await scopedDb(t.ctx).contactNote.count()).toBe(0);
  });

  test("an empty or 2001-character note → VALIDATION; 2000 is fine", async () => {
    const t = await team("x");
    await expectAppError(addNote(t.owner, t.contactId, "   "), "VALIDATION");
    await expectAppError(addNote(t.owner, t.contactId, "a".repeat(2001)), "VALIDATION");
    const { noteId } = await addNote(t.owner, t.contactId, "a".repeat(2000));
    await expectAppError(editNote(t.owner, noteId, ""), "VALIDATION");
  });

  test("adding a note is logged without its text", async () => {
    const t = await team("x");
    const { noteId } = await addNote(t.ahmad.headers, t.contactId, "رقمها الثاني 0559999999");
    const entries = await listActivity(t.owner, t.contactId);
    const added = entries.find((e) => e.type === "NOTE_ADDED")!;
    expect([added.actorName, added.data]).toEqual(["أحمد", { noteId }]);
    expectNoPii(entries, ["رقمها"]);
  });

  test("a removed author's note stays; nobody can edit it, the owner can delete it", async () => {
    const t = await team("x");
    const { noteId } = await addNote(t.ahmad.headers, t.contactId, "ملاحظة");
    const member = (await listMembers(t.owner)).find((m) => m.email === t.ahmad.email)!;
    await removeMember(t.owner, member.memberId);

    const detail = await getContact(t.owner, t.contactId);
    expect(detail.notes[0]).toMatchObject({ id: noteId, authorMemberId: null, authorName: null });
    await expectAppError(editNote(t.owner, noteId, "x"), "FORBIDDEN");
    await expectAppError(deleteNote(t.noura.headers, noteId), "FORBIDDEN");
    await deleteNote(t.owner, noteId);
  });
});

describe("marketing consent", () => {
  test("history keeps every change; current = latest; no record = NONE", async () => {
    const t = await team("x");
    expect((await currentConsent(t.ctx, t.contactId)).status).toBe("NONE");

    await recordConsent(t.ahmad.headers, t.contactId, "GRANTED", "WHATSAPP");
    await recordConsent(t.noura.headers, t.contactId, "REVOKED", "MANUAL");

    const now = await currentConsent(t.ctx, t.contactId);
    expect([now.status, now.source]).toEqual(["REVOKED", "MANUAL"]);
    expect(now.at).toBeInstanceOf(Date);
    const history = await scopedDb(t.ctx).contactConsent.findMany({ orderBy: { createdAt: "asc" } });
    expect(history.map((h) => h.status)).toEqual(["GRANTED", "REVOKED"]);
    expect((await getContact(t.owner, t.contactId)).consent.status).toBe("REVOKED");
  });

  test("each change writes an activity entry and an audit entry without personal data", async () => {
    const t = await team("x");
    await recordConsent(t.ahmad.headers, t.contactId, "GRANTED", "MANUAL");

    const entries = (await listActivity(t.owner, t.contactId)).filter((e) => e.type === "CONSENT_CHANGED");
    expect(entries.map((e) => e.data)).toEqual([{ status: "GRANTED", source: "MANUAL" }]);

    const audit = await scopedDb(t.ctx).auditLog.findMany({ where: { action: "consent.changed" } });
    expect(audit).toHaveLength(1);
    expect([audit[0].entityType, audit[0].entityId]).toEqual(["Contact", t.contactId]);
    expectNoPii(audit.map((a) => ({ data: a.metadata })), ["سارة"]);
  });

  test("invalid status or source → VALIDATION", async () => {
    const t = await team("x");
    await expectAppError(recordConsent(t.owner, t.contactId, "MAYBE" as "GRANTED", "MANUAL"), "VALIDATION");
    await expectAppError(recordConsent(t.owner, t.contactId, "GRANTED", "SMS" as "MANUAL"), "VALIDATION");
  });
});

describe("tenant isolation", () => {
  test("another workspace's contact or note → NOT_FOUND, and nothing changes", async () => {
    const a = await team("a");
    const b = await team("b");
    const { noteId } = await addNote(b.owner, b.contactId, "سرية");

    await expectAppError(addNote(a.owner, b.contactId, "x"), "NOT_FOUND");
    await expectAppError(editNote(a.owner, noteId, "x"), "NOT_FOUND");
    await expectAppError(deleteNote(a.owner, noteId), "NOT_FOUND");
    await expectAppError(recordConsent(a.owner, b.contactId, "GRANTED", "MANUAL"), "NOT_FOUND");

    expect((await prisma.contactNote.findUniqueOrThrow({ where: { id: noteId } })).body).toBe("سرية");
    expect(await prisma.contactConsent.count()).toBe(0);
  });
});
