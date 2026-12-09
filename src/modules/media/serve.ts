import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { defaultStorage, type MediaStorage } from "./storage";
import { baseMime, MEDIA_MIME_ALLOW } from "./types";

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * A stored image/voice note for a signed-in member of the message's workspace. Everything else — another
 * workspace, unknown id, not stored yet, a type outside the allow-list, a missing file — is NOT_FOUND, so a
 * guessed id reveals nothing. The Content-Type comes from the allow-list only (never served as a page).
 */
export async function openMediaForStaff(
  headers: Headers,
  messageId: string,
  deps: { storage?: MediaStorage } = {},
): Promise<{ stream: ReadableStream<Uint8Array>; size: number; contentType: string }> {
  if (!ID.test(messageId)) throw new AppError("NOT_FOUND");
  const ctx = await requireWorkspaceContext(headers);
  const row = await scopedDb(ctx).messageMedia.findFirst({
    where: { messageId, status: "STORED" },
    select: { storageKey: true, mimeType: true },
  });
  const contentType = row?.mimeType ? baseMime(row.mimeType) : null;
  if (!row?.storageKey || !contentType || !MEDIA_MIME_ALLOW.has(contentType)) throw new AppError("NOT_FOUND");
  const file = await (deps.storage ?? defaultStorage()).get(row.storageKey);
  if (!file) throw new AppError("NOT_FOUND");
  return { ...file, contentType };
}
