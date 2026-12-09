import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localDiskStorage, type MediaStorage } from "@/modules/media/storage";
import type { DownloadResult, MediaDownloader } from "@/modules/whatsapp/media";
import type { SttClient, SttResult } from "@/modules/media/stt";

/** A local-disk storage in a fresh temp folder; call cleanup() in afterEach. */
export async function tempStorage(): Promise<{ storage: MediaStorage; dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "media-"));
  return { storage: localDiskStorage(dir), dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** A Meta downloader that never calls Meta: per media id, a result (default: a small OGG voice note). */
export function fakeDownloader(results: Record<string, DownloadResult | ((n: number) => DownloadResult)> = {}) {
  const calls: Array<{ mediaId: string; maxBytes: number }> = [];
  const downloader: MediaDownloader & { calls: typeof calls } = {
    calls,
    async download(mediaId, maxBytes) {
      calls.push({ mediaId, maxBytes });
      const r = results[mediaId];
      const n = calls.filter((c) => c.mediaId === mediaId).length;
      if (typeof r === "function") return r(n);
      return r ?? { ok: true, bytes: Buffer.from(`OggS-${mediaId}`), mimeType: "audio/ogg", sizeBytes: 5 + mediaId.length };
    },
  };
  return downloader;
}

/** A speech-to-text client that never calls a provider; `result` may depend on the call number (1, 2…). */
export function fakeStt(result: SttResult | ((n: number) => SttResult) = { ok: true, text: "عندكم شقة بالملقا؟", seconds: 4.2, model: "fake-stt" }) {
  const calls: Array<{ bytes: Buffer; mimeType: string }> = [];
  const client: SttClient & { calls: typeof calls } = {
    calls,
    async transcribe(audio, mimeType) {
      calls.push({ bytes: audio, mimeType });
      return typeof result === "function" ? result(calls.length) : result;
    },
  };
  return client;
}
