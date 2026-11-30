import { z } from "zod";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

const noteBody = z.string().trim().min(1).max(2000);

function parseBody(body: string): string {
  const parsed = noteBody.safeParse(body);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

async function memberIdOf(tx: Tx, ctx: WorkspaceContext): Promise<string | null> {
  const member = await tx.member.findUnique({
    where: { organizationId_userId: { organizationId: ctx.workspaceId, userId: ctx.userId } },
    select: { id: true },
  });
  return member?.id ?? null;
}

/** The note (in ctx's workspace) and whether the current user wrote it. Another workspace's note → NOT_FOUND. */
async function requireNote(tx: Tx, ctx: WorkspaceContext, noteId: string) {
  const note = await tx.contactNote.findFirst({ where: { id: noteId }, select: { id: true, authorMemberId: true } });
  if (!note) throw new AppError("NOT_FOUND");
  const me = await memberIdOf(tx, ctx);
  return { note, isAuthor: me !== null && note.authorMemberId === me };
}

/** Adds a team note to a customer (1–2000 characters). Logged without its text. */
export async function addNote(headers: Headers, contactId: string, body: string): Promise<{ noteId: string }> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const text = parseBody(body);
  return scopedDb(ctx).$transaction(async (tx) => {
    const contact = await tx.contact.findFirst({ where: { id: contactId }, select: { id: true } });
    if (!contact) throw new AppError("NOT_FOUND");
    const note = await tx.contactNote.create({
      data: { workspaceId: ctx.workspaceId, contactId, authorMemberId: await memberIdOf(tx, ctx), body: text },
      select: { id: true },
    });
    await recordActivity(tx, { contactId, type: "NOTE_ADDED", actor: { type: "USER", id: ctx.userId }, data: { noteId: note.id } });
    return { noteId: note.id };
  });
}

/** Only the author edits a note (not even the owner: it is their words). Otherwise FORBIDDEN. */
export async function editNote(headers: Headers, noteId: string, body: string): Promise<void> {
  requireId(noteId);
  const ctx = await requireWorkspaceContext(headers);
  const text = parseBody(body);
  await scopedDb(ctx).$transaction(async (tx) => {
    const { isAuthor } = await requireNote(tx, ctx, noteId);
    if (!isAuthor) throw new AppError("FORBIDDEN");
    await tx.contactNote.update({ where: { id: noteId }, data: { body: text } });
  });
}

/** The author or the workspace owner deletes a note. Otherwise FORBIDDEN. */
export async function deleteNote(headers: Headers, noteId: string): Promise<void> {
  requireId(noteId);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const { isAuthor } = await requireNote(tx, ctx, noteId);
    if (!isAuthor && ctx.role !== "owner") throw new AppError("FORBIDDEN");
    await tx.contactNote.delete({ where: { id: noteId } });
  });
}
