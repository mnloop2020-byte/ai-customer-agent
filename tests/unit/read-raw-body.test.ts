import { describe, expect, test } from "vitest";
import { PayloadTooLargeError, readRawBody } from "@/shared/http/read-json";

const streamed = (chunks: string[]) =>
  new Request("http://x.test/", {
    method: "POST",
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
    duplex: "half",
  } as RequestInit);

describe("readRawBody", () => {
  test("returns the exact bytes (the signature is computed over them)", async () => {
    const body = '{"a": "مرحبا",\n "b": 1}';
    const raw = await readRawBody(new Request("http://x.test/", { method: "POST", body }), 1024);
    expect(raw.equals(Buffer.from(body))).toBe(true);
    expect((await readRawBody(new Request("http://x.test/", { method: "POST" }), 1024)).length).toBe(0);
  });

  test("too large by Content-Length or by the bytes actually streamed → PayloadTooLargeError", async () => {
    const declared = new Request("http://x.test/", { method: "POST", body: "x".repeat(11), headers: { "content-length": "11" } });
    await expect(readRawBody(declared, 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
    await expect(readRawBody(streamed(["12345", "678901"]), 10)).rejects.toBeInstanceOf(PayloadTooLargeError);
    expect((await readRawBody(streamed(["12345", "67890"]), 10)).toString()).toBe("1234567890");
  });
});
