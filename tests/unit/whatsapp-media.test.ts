import { describe, expect, test } from "vitest";
import { metaMediaDownloader } from "@/modules/whatsapp/media";
import { jsonResponse, queuedFetch } from "../helpers/fetch";

const TOKEN = "EAAG-very-secret-access-token";
const lookup = (over: Record<string, unknown> = {}) =>
  jsonResponse({ messaging_product: "whatsapp", url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1", mime_type: "audio/ogg; codecs=opus", sha256: "s", file_size: 5, id: "m1", ...over });
const bytes = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "audio/ogg" } });
const metaError = (code: number, status = 400) => jsonResponse({ error: { message: "x", code } }, status);

function downloader(queue: Array<Response | Error | "hang">, timeoutMs = 15_000) {
  const f = queuedFetch(queue);
  return { d: metaMediaDownloader({ accessToken: TOKEN, graphVersion: "v23.0", fetchFn: f.fn, timeoutMs }), requests: f.requests };
}

describe("Meta media downloader", () => {
  test("download: lookup then GET url with Bearer → bytes + base mime", async () => {
    const { d, requests } = downloader([lookup(), bytes("OggS!")]);
    const result = await d.download("m1", 1000);
    expect(result).toEqual({ ok: true, bytes: Buffer.from("OggS!"), mimeType: "audio/ogg", sizeBytes: 5 });
    expect(requests[0].url).toBe("https://graph.facebook.com/v23.0/m1");
    expect(requests[1].url).toBe("https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1");
    for (const r of requests) expect(new Headers(r.init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  test("download: 404 on the url → one fresh lookup, second url succeeds", async () => {
    const { d, requests } = downloader([lookup(), bytes("gone", 404), lookup({ url: "https://lookaside.fbsbx.com/new" }), bytes("OggS!")]);
    expect(await d.download("m1", 1000)).toMatchObject({ ok: true, bytes: Buffer.from("OggS!") });
    expect(requests.map((r) => r.url)).toEqual([
      "https://graph.facebook.com/v23.0/m1",
      "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
      "https://graph.facebook.com/v23.0/m1",
      "https://lookaside.fbsbx.com/new",
    ]);
    const twice = downloader([lookup(), bytes("gone", 404), lookup(), bytes("gone", 404)]);
    expect(await twice.d.download("m1", 1000)).toEqual({ ok: false, retryable: true, code: "http_404" });
  });

  test("download: file_size over max → too_large without fetching the url; body over max while streaming → too_large", async () => {
    const big = downloader([lookup({ file_size: 2000 })]);
    expect(await big.d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "too_large" });
    expect(big.requests).toHaveLength(1);
    const lying = downloader([lookup({ file_size: 5 }), bytes("x".repeat(1001))]);
    expect(await lying.d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "too_large" });
  });

  test("download: image/svg+xml → bad_mime, permanent; a non-https url → invalid_response", async () => {
    const svg = downloader([lookup({ mime_type: "image/svg+xml" })]);
    expect(await svg.d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "bad_mime" });
    expect(svg.requests).toHaveLength(1);
    const http = downloader([lookup({ url: "http://169.254.169.254/latest" })]);
    expect(await http.d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "invalid_response" });
    expect(http.requests).toHaveLength(1);
  });

  test("download: 500 → retryable; 190 → permanent; timeout → retryable 'timeout'; network → retryable", async () => {
    expect(await downloader([new Response("x", { status: 500 })]).d.download("m1", 1000)).toEqual({ ok: false, retryable: true, code: "http_500" });
    expect(await downloader([metaError(190, 401)]).d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "190" });
    expect(await downloader([metaError(100, 400)]).d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "100" });
    expect(await downloader(["hang"], 20).d.download("m1", 1000)).toEqual({ ok: false, retryable: true, code: "timeout" });
    expect(await downloader([lookup(), "hang"], 20).d.download("m1", 1000)).toEqual({ ok: false, retryable: true, code: "timeout" });
    expect(await downloader([new TypeError("fetch failed")]).d.download("m1", 1000)).toEqual({ ok: false, retryable: true, code: "network" });
    expect(await downloader([jsonResponse({ nothing: true })]).d.download("m1", 1000)).toEqual({ ok: false, retryable: false, code: "invalid_response" });
  });

  test("results never contain the token", async () => {
    const results = [
      await downloader([metaError(190, 401)]).d.download("m1", 1000),
      await downloader([new TypeError(`fetch failed ${TOKEN}`)]).d.download("m1", 1000),
    ];
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });
});
