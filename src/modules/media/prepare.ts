import { Prisma } from "@/generated/prisma/client";
import { defaultMediaDownloader, type DownloadResult, type MediaDownloader } from "@/modules/whatsapp/media";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";
import { defaultStorage, mediaKey, type MediaStorage } from "./storage";
import { defaultSttClient, type SttClient, type SttResult } from "./stt";
import { MEDIA_MAX_BYTES } from "./types";

// Download → store → (voice) transcribe, before the agent answers (spec §5.3) and again from the sweep for
// what failed (§5.5). Never throws. A media row is claimed with one conditional UPDATE (claimedUntil), so
// two turns or a turn and the sweep never download or transcribe the same file twice. One attempt counter
// covers download and transcription; after a retryable failure the row waits `nextAttemptAt`.
// Logs carry ids and codes only: never the media id, transcript, file path or bytes.

export type PrepareDeps = {
  downloader?: MediaDownloader | null;
  stt?: SttClient | null;
  storage?: MediaStorage;
  now?: () => Date;
  /** How long a turn waits for a row another prepare holds (default 15 s). */
  waitMs?: number;
};

const MIN = 60_000;
const CLAIM_MS = MIN;
const WAIT_MS = 15_000;
const WAIT_POLL_MS = 500;
/** Minutes to wait after the n-th failed attempt. */
const BACKOFF_MIN = [1, 5, 15, 60, 240];
const MAX_ATTEMPTS = 5;
/** Meta's webhook media ids expire after 7 days: no retry after that. */
const MAX_AGE_MS = 7 * 24 * 60 * MIN;
/** The sweep only picks up never-tried rows this old (younger: the turn may still be preparing them). */
const UNTRIED_MIN_AGE_MS = 2 * MIN;
/** Customer messages prepared before a turn: the latest few since the last agent/staff reply. */
const SCOPE = 5;
/** The sweep's media step starts no new row after this long, so a hanging provider cannot stall the sweep. */
const SWEEP_BUDGET_MS = 30_000;

const errName = (error: unknown) => (error instanceof Error ? error.name : typeof error);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Row = Prisma.MessageMediaGetPayload<object>;
type Db = ReturnType<typeof scopedDb>;

const needsWork = (r: Pick<Row, "status" | "transcriptStatus">) => r.status === "PENDING" || r.transcriptStatus === "PENDING";

function resolveDeps(deps: PrepareDeps) {
  return {
    downloader: deps.downloader === undefined ? defaultMediaDownloader() : deps.downloader,
    stt: deps.stt === undefined ? defaultSttClient() : deps.stt,
    storage: deps.storage ?? defaultStorage(),
    now: deps.now ?? (() => new Date()),
    waitMs: deps.waitMs ?? WAIT_MS,
  };
}
type Deps = ReturnType<typeof resolveDeps>;

/** Takes the row for this prepare if it needs work, is due and nobody holds it. Counts one attempt. */
async function claim(db: Db, id: string, now: Date): Promise<boolean> {
  const { count } = await db.messageMedia.updateMany({
    where: {
      id,
      attempts: { lt: MAX_ATTEMPTS },
      OR: [{ status: "PENDING" }, { transcriptStatus: "PENDING" }],
      AND: [
        { OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
        { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      ],
    },
    data: { claimedUntil: new Date(now.getTime() + CLAIM_MS), attempts: { increment: 1 } },
  });
  return count === 1;
}

/** A failed attempt: wait for the next one, or give up (after 5 attempts, or on a permanent error). */
function failure(row: Row, now: Date, code: string, retryable: boolean, stage: "download" | "transcript"): Prisma.MessageMediaUpdateManyMutationInput {
  const giveUp = !retryable || row.attempts >= MAX_ATTEMPTS;
  if (!giveUp) {
    return { failureCode: code, nextAttemptAt: new Date(now.getTime() + BACKOFF_MIN[row.attempts - 1] * MIN), claimedUntil: null };
  }
  const finalStatus = stage === "download" ? { status: code === "too_large" ? ("TOO_LARGE" as const) : ("FAILED" as const) } : {};
  // Without a file there can be no transcript either.
  const transcript = row.transcriptStatus === "PENDING" ? { transcriptStatus: "FAILED" as const } : {};
  return { ...finalStatus, ...transcript, failureCode: code, nextAttemptAt: null, claimedUntil: null };
}

async function readStored(storage: MediaStorage, key: string): Promise<Buffer | null> {
  const file = await storage.get(key);
  if (!file) return null;
  return Buffer.from(await new Response(file.stream).arrayBuffer());
}

/** The work on a claimed row. Returns the final update. */
async function work(row: Row, d: Deps): Promise<Prisma.MessageMediaUpdateManyMutationInput> {
  const now = d.now();
  let bytes: Buffer | null = null;
  let mimeType = row.mimeType;
  const stored: Prisma.MessageMediaUpdateManyMutationInput = {};

  if (row.status === "PENDING") {
    if (!d.downloader) return failure(row, now, "not_configured", true, "download");
    let result: DownloadResult;
    try {
      result = await d.downloader.download(row.providerMediaId, MEDIA_MAX_BYTES[row.kind as "IMAGE" | "AUDIO"]);
    } catch {
      result = { ok: false, retryable: true, code: "download_error" };
    }
    if (!result.ok) return failure(row, now, result.code, result.retryable, "download");
    const key = mediaKey(row.workspaceId, row.messageId);
    try {
      await d.storage.put(key, result.bytes);
    } catch {
      return failure(row, now, "storage_error", true, "download");
    }
    bytes = result.bytes;
    mimeType = result.mimeType;
    Object.assign(stored, { status: "STORED", mimeType, sizeBytes: result.sizeBytes, storageKey: key, failureCode: null });
  }

  if (row.kind === "AUDIO" && row.transcriptStatus === "PENDING") {
    if (!d.stt) return { ...stored, transcriptStatus: "OFF", nextAttemptAt: null, claimedUntil: null };
    if (!bytes) {
      bytes = row.storageKey ? await readStored(d.storage, row.storageKey).catch(() => null) : null;
      if (!bytes) return { ...stored, ...failure(row, now, "file_missing", false, "transcript") };
    }
    const transcribe = async (): Promise<SttResult> => {
      try {
        return await d.stt!.transcribe(bytes!, mimeType ?? "audio/ogg");
      } catch {
        return { ok: false, retryable: true, code: "stt_error" };
      }
    };
    let result = await transcribe();
    if (!result.ok && result.retryable) result = await transcribe(); // one quick retry (429/5xx)
    if (!result.ok) return { ...stored, ...failure(row, now, result.code, result.retryable, "transcript") };
    return {
      ...stored,
      transcriptStatus: "DONE",
      transcript: result.text,
      transcriptModel: result.model,
      audioSeconds: result.seconds,
      failureCode: null,
      nextAttemptAt: null,
      claimedUntil: null,
    };
  }
  return { ...stored, nextAttemptAt: null, claimedUntil: null };
}

/** Prepares one media row of this workspace if it is due and free. Never throws. */
export async function prepareOne(workspaceId: string, mediaId: string, deps: PrepareDeps = {}): Promise<void> {
  const d = resolveDeps(deps);
  const db = scopedDb({ workspaceId });
  try {
    if (!(await claim(db, mediaId, d.now()))) return;
    const row = await db.messageMedia.findFirst({ where: { id: mediaId } });
    if (!row) return;
    const data = await work(row, d);
    const { count } = await db.messageMedia.updateMany({ where: { id: mediaId }, data });
    if (count === 0) {
      // The customer was deleted while we worked (crm/erase.ts): the file must not outlive them.
      await d.storage.delete(mediaKey(workspaceId, row.messageId));
      return;
    }
    logger.info(
      { workspaceId, mediaRowId: mediaId, kind: row.kind, attempt: row.attempts, status: data.status ?? row.status, transcriptStatus: data.transcriptStatus ?? row.transcriptStatus, failureCode: data.failureCode ?? null },
      "media prepared",
    );
  } catch (error) {
    logger.error({ workspaceId, mediaRowId: mediaId, errName: errName(error) }, "media prepare failed");
    // Release the claim so a later attempt can run (the attempt stays counted).
    await db.messageMedia.updateMany({ where: { id: mediaId }, data: { claimedUntil: null } }).catch(() => undefined);
  }
}

/**
 * Before a turn: prepares the media of the customer's latest messages since the last agent/staff reply
 * (at most 5), so a voice note followed by "؟" is transcribed before the "؟" turn builds its history.
 * A row another prepare holds is waited for (up to `waitMs`), then left as it is. Never throws.
 */
export async function prepareConversationMedia(workspaceId: string, conversationId: string, deps: PrepareDeps = {}): Promise<void> {
  const d = resolveDeps(deps);
  const db = scopedDb({ workspaceId });
  try {
    const lastReply = await db.message.findFirst({
      where: { conversationId, senderType: { in: ["AI", "USER"] } },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });
    const messages = await db.message.findMany({
      where: { conversationId, senderType: "CONTACT", seq: { gt: lastReply?.seq ?? 0 } },
      orderBy: { seq: "desc" },
      take: SCOPE,
      select: { id: true },
    });
    if (messages.length === 0) return;
    const rows = await db.messageMedia.findMany({
      where: { messageId: { in: messages.map((m) => m.id) }, OR: [{ status: "PENDING" }, { transcriptStatus: "PENDING" }] },
      select: { id: true },
    });

    for (const { id } of rows) {
      const deadline = Date.now() + d.waitMs;
      let tried = false;
      for (;;) {
        const current = await db.messageMedia.findFirst({ where: { id }, select: { claimedUntil: true, status: true, transcriptStatus: true } });
        if (!current || !needsWork(current)) break; // done (by us or by another prepare)
        const heldByOther = current.claimedUntil !== null && current.claimedUntil >= d.now();
        if (heldByOther) {
          // Another turn (or the sweep) is downloading/transcribing it: wait for its result.
          if (Date.now() >= deadline) break;
          await sleep(WAIT_POLL_MS);
          continue;
        }
        if (tried) break; // our attempt failed and is waiting for its retry time: go on without it
        tried = true;
        await prepareOne(workspaceId, id, deps);
      }
    }
  } catch (error) {
    logger.error({ workspaceId, conversationId, errName: errName(error) }, "conversation media prepare failed");
  }
}

/**
 * The sweep's step (global, ids only, like the sweep's other queries). First, rows that can never finish —
 * still PENDING after their last attempt, or for messages past Meta's 7 days — become FAILED, so staff see
 * "could not load" instead of "loading" forever. Then rows still needing work that are due — after a failed
 * attempt (nextAttemptAt passed), or never tried and over 2 minutes old (a turn lost to a restart) — are
 * prepared, each in its own workspace, until `budgetMs` is spent (at least one row per run). Never runs an
 * agent turn: a late file or transcript is for staff only. Returns how many rows were tried.
 */
export async function retryDueMedia(deps: PrepareDeps, batch: number, budgetMs = SWEEP_BUDGET_MS): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const expiredBefore = new Date(now.getTime() - MAX_AGE_MS);
  await prisma.$executeRaw`
    UPDATE "message_media" AS mm SET
      "status" = CASE WHEN mm."status" = 'PENDING' THEN 'FAILED'::"MediaStatus" ELSE mm."status" END,
      "transcriptStatus" = CASE WHEN mm."transcriptStatus" = 'PENDING' THEN 'FAILED'::"TranscriptStatus" ELSE mm."transcriptStatus" END,
      "failureCode" = CASE WHEN m."createdAt" <= ${expiredBefore} THEN 'expired' ELSE COALESCE(mm."failureCode", 'gave_up') END,
      "nextAttemptAt" = NULL,
      "claimedUntil" = NULL,
      "updatedAt" = ${now}
    FROM "message" m
    WHERE m."workspaceId" = mm."workspaceId" AND m."id" = mm."messageId"
      AND (mm."status" = 'PENDING' OR mm."transcriptStatus" = 'PENDING')
      AND (mm."claimedUntil" IS NULL OR mm."claimedUntil" < ${now})
      AND (mm."attempts" >= ${MAX_ATTEMPTS} OR m."createdAt" <= ${expiredBefore})`;

  const rows = await prisma.$queryRaw<Array<{ workspaceId: string; id: string }>>`
    SELECT mm."workspaceId", mm."id"
    FROM "message_media" mm
    JOIN "message" m ON m."workspaceId" = mm."workspaceId" AND m."id" = mm."messageId"
    WHERE (mm."status" = 'PENDING' OR mm."transcriptStatus" = 'PENDING')
      AND mm."attempts" < ${MAX_ATTEMPTS}
      AND (mm."claimedUntil" IS NULL OR mm."claimedUntil" < ${now})
      AND (mm."nextAttemptAt" <= ${now}
           OR (mm."nextAttemptAt" IS NULL AND mm."createdAt" <= ${new Date(now.getTime() - UNTRIED_MIN_AGE_MS)}))
      AND m."createdAt" > ${expiredBefore}
    ORDER BY mm."createdAt" ASC
    LIMIT ${batch}`;
  const started = Date.now();
  let tried = 0;
  for (const row of rows) {
    if (tried > 0 && Date.now() - started >= budgetMs) break; // the rest waits for the next sweep
    await prepareOne(row.workspaceId, row.id, deps);
    tried += 1;
  }
  return tried;
}
