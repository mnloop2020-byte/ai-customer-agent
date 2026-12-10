import type { MediaStatus, TranscriptStatus } from "@/generated/prisma/client";
import type { ScopedTx } from "@/shared/db/scoped";

/** A message's image/voice note as staff see it (Part 3d). Never part of the visitor's views. */
export type MediaView = { status: MediaStatus; transcriptStatus: TranscriptStatus; transcript: string | null; mimeType: string | null };

const MEDIA_SELECT = { messageId: true, status: true, transcriptStatus: true, transcript: true, mimeType: true } as const;

const toView = (r: { status: MediaStatus; transcriptStatus: TranscriptStatus; transcript: string | null; mimeType: string | null }): MediaView => ({
  status: r.status,
  transcriptStatus: r.transcriptStatus,
  transcript: r.transcript,
  mimeType: r.mimeType,
});

/** The media of these messages, by message id (messages without media are absent). */
export async function mediaViewsOf(db: ScopedTx, messageIds: string[]): Promise<Map<string, MediaView>> {
  if (messageIds.length === 0) return new Map();
  const rows = await db.messageMedia.findMany({ where: { messageId: { in: messageIds } }, select: MEDIA_SELECT });
  return new Map(rows.map((r) => [r.messageId, toView(r)]));
}

/** How many of the latest customer messages with media the staff poll reports (a transcript arrives later). */
const MEDIA_TAKE = 50;

/** Current media of the conversation's latest customer messages that have media (newest first). */
export async function recentMediaUpdates(db: ScopedTx, conversationId: string): Promise<Array<{ id: string; media: MediaView }>> {
  const rows = await db.messageMedia.findMany({
    where: { message: { conversationId, direction: "INBOUND" } },
    orderBy: { createdAt: "desc" },
    take: MEDIA_TAKE,
    select: MEDIA_SELECT,
  });
  return rows.map((r) => ({ id: r.messageId, media: toView(r) }));
}
