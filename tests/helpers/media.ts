import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localDiskStorage, type MediaStorage } from "@/modules/media/storage";

/** A local-disk storage in a fresh temp folder; call cleanup() in afterEach. */
export async function tempStorage(): Promise<{ storage: MediaStorage; dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "media-"));
  return { storage: localDiskStorage(dir), dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
