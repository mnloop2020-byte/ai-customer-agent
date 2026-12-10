import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { env } from "@/shared/config/env";

// Where media files live (spec §4.1, approach C): one small interface, the driver chosen by STORAGE_DRIVER.
// "local" now (a git-ignored folder); an S3-compatible driver when hosting is chosen. Callers never build
// paths: keys come only from mediaKey(). There is no delete flow in the app yet — any future delete of a
// contact, conversation or workspace must delete its files too (PDPL erasure).

export type ByteRange = { start: number; end?: number };
export type StoredFile = { stream: ReadableStream<Uint8Array>; size: number; range?: { start: number; end: number } };

export type MediaStorage = {
  put(key: string, bytes: Buffer): Promise<void>;
  /**
   * The file (or, with `range`, the bytes start..end inclusive; end clamped to the file; a start past the end
   * → the whole file). `size` is always the whole file; `range` is what the stream holds when it is a part.
   */
  get(key: string, range?: ByteRange): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
};

const ID = /^[a-zA-Z0-9_-]+$/;

/** The storage key of a message's file: built only from our own ids. */
export function mediaKey(workspaceId: string, messageId: string): string {
  if (!ID.test(workspaceId) || !ID.test(messageId)) throw new Error("Invalid media key id");
  return `${workspaceId}/${messageId}`;
}

/** Files under `rootDir`; a key that would resolve outside it is refused. */
export function localDiskStorage(rootDir: string): MediaStorage {
  const root = resolve(rootDir);
  const pathOf = (key: string) => {
    const path = resolve(root, key);
    const rel = relative(root, path);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("Media key outside the storage root");
    return path;
  };

  return {
    async put(key, bytes) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, bytes);
        await rename(temp, path); // a reader never sees a half-written file
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },
    async get(key, range) {
      const path = pathOf(key);
      try {
        const info = await stat(path);
        if (!info.isFile()) return null;
        if (range && range.start < info.size) {
          const part = { start: range.start, end: Math.min(range.end ?? info.size - 1, info.size - 1) };
          return { stream: Readable.toWeb(createReadStream(path, part)) as ReadableStream<Uint8Array>, size: info.size, range: part };
        }
        return { stream: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>, size: info.size };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

/** The configured storage (STORAGE_DRIVER; only "local" exists today). */
export function defaultStorage(): MediaStorage {
  return localDiskStorage(env.STORAGE_LOCAL_DIR);
}
