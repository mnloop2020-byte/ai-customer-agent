import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { localDiskStorage, mediaKey, type MediaStorage } from "@/modules/media/storage";
import { baseMime, MEDIA_MIME_ALLOW } from "@/modules/media/types";

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe("local disk storage", () => {
  let dir: string;
  let storage: MediaStorage;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "media-storage-"));
    storage = localDiskStorage(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("put then get returns the same bytes and size; get of a missing key → null", async () => {
    const bytes = Buffer.from("OggS fake voice note bytes");
    await storage.put("ws1/msg1", bytes);
    const file = await storage.get("ws1/msg1");
    expect(file?.size).toBe(bytes.length);
    expect(await readAll(file!.stream)).toEqual(bytes);
    expect(await storage.get("ws1/missing")).toBeNull();
  });

  test("get with a byte range returns that part, the full size and the served range; end clamped; start past the end → whole file", async () => {
    await storage.put("ws1/msg1", Buffer.from("0123456789"));
    const part = await storage.get("ws1/msg1", { start: 2, end: 4 });
    expect(part?.size).toBe(10);
    expect(part?.range).toEqual({ start: 2, end: 4 });
    expect((await readAll(part!.stream)).toString()).toBe("234");
    const open = await storage.get("ws1/msg1", { start: 7 });
    expect(open?.range).toEqual({ start: 7, end: 9 });
    expect((await readAll(open!.stream)).toString()).toBe("789");
    const clamped = await storage.get("ws1/msg1", { start: 8, end: 99 });
    expect(clamped?.range).toEqual({ start: 8, end: 9 });
    const past = await storage.get("ws1/msg1", { start: 10 });
    expect(past?.range).toBeUndefined();
    expect((await readAll(past!.stream)).toString()).toBe("0123456789");
  });

  test("put leaves no temporary file behind", async () => {
    await storage.put("ws1/msg2", Buffer.from("x"));
    expect(await readdir(join(dir, "ws1"))).toEqual(["msg2"]);
  });

  test("delete removes the file; deleting a missing key does not throw", async () => {
    await storage.put("ws1/msg1", Buffer.from("x"));
    await storage.delete("ws1/msg1");
    expect(await storage.get("ws1/msg1")).toBeNull();
    await expect(storage.delete("ws1/msg1")).resolves.toBeUndefined();
  });

  test("a key that resolves outside the root is refused by put/get/delete", async () => {
    await writeFile(join(dir, "..", "outside-secret.txt"), "secret").catch(() => undefined);
    await expect(storage.put("../escape", Buffer.from("x"))).rejects.toThrow();
    await expect(storage.get("../outside-secret.txt")).rejects.toThrow();
    await expect(storage.delete("ws1/../../x")).rejects.toThrow();
    await rm(join(dir, "..", "outside-secret.txt"), { force: true });
  });
});

describe("mediaKey", () => {
  test("joins workspace and message ids", () => {
    expect(mediaKey("ws_1", "cmsg-2")).toBe("ws_1/cmsg-2");
  });

  test("rejects '../x', 'a/b', ''", () => {
    for (const bad of ["../x", "a/b", "", "a b", "a\b"]) {
      expect(() => mediaKey(bad, "m1")).toThrow();
      expect(() => mediaKey("ws1", bad)).toThrow();
    }
  });
});

describe("media types", () => {
  test("baseMime('audio/ogg; codecs=opus') === 'audio/ogg' and it is allowed; 'image/svg+xml' is not", () => {
    expect(baseMime("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(baseMime(" Image/JPEG ")).toBe("image/jpeg");
    expect(MEDIA_MIME_ALLOW.has(baseMime("audio/ogg; codecs=opus"))).toBe(true);
    expect(MEDIA_MIME_ALLOW.has("image/svg+xml")).toBe(false);
    expect(MEDIA_MIME_ALLOW.has("text/html")).toBe(false);
  });
});
