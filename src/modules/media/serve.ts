import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { defaultStorage, type ByteRange, type MediaStorage, type StoredFile } from "./storage";
import { baseMime, MEDIA_MIME_ALLOW } from "./types";

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * One `Range: bytes=start-end` or `bytes=start-` (what Safari's audio player sends). Anything else — several
 * ranges, a suffix range, end before start, another unit — is ignored and the whole file is served (allowed
 * by HTTP), which keeps this small.
 */
export function parseByteRange(header: string | null): ByteRange | undefined {
  const match = header?.trim().match(/^bytes=(\d{1,15})-(\d{0,15})$/);
  if (!match) return undefined;
  const start = Number(match[1]);
  const end = match[2] === "" ? undefined : Number(match[2]);
  return end !== undefined && end < start ? undefined : { start, end };
}

/**
 * A stored image/voice note for a signed-in member of the message's workspace. Everything else — another
 * workspace, unknown id, not stored yet, a type outside the allow-list, a missing file — is NOT_FOUND, so a
 * guessed id reveals nothing. The Content-Type comes from the allow-list only (never served as a page).
 */
export async function openMediaForStaff(
  headers: Headers,
  messageId: string,
  deps: { storage?: MediaStorage } = {},
): Promise<StoredFile & { contentType: string }> {
  if (!ID.test(messageId)) throw new AppError("NOT_FOUND");
  const ctx = await requireWorkspaceContext(headers);
  const row = await scopedDb(ctx).messageMedia.findFirst({
    where: { messageId, status: "STORED" },
    select: { storageKey: true, mimeType: true },
  });
  const contentType = row?.mimeType ? baseMime(row.mimeType) : null;
  if (!row?.storageKey || !contentType || !MEDIA_MIME_ALLOW.has(contentType)) throw new AppError("NOT_FOUND");
  const file = await (deps.storage ?? defaultStorage()).get(row.storageKey, parseByteRange(headers.get("range")));
  if (!file) throw new AppError("NOT_FOUND");
  return { ...file, contentType };
}
