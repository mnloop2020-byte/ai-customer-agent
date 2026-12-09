import { env, whatsappConfigured } from "@/shared/config/env";
import { baseMime, MEDIA_MIME_ALLOW } from "@/modules/media/types";

// Downloads a customer's WhatsApp image/voice note from Meta (Part 3d): GET /{media-id} gives a URL valid
// 5 minutes, then GET that URL with the same Bearer token gives the bytes. Tests inject fakeDownloader
// (tests/helpers/media.ts) and never call Meta. Results carry a code only — never the token, the media id,
// the URL or Meta's message text.

export type DownloadResult =
  | { ok: true; bytes: Buffer; mimeType: string; sizeBytes: number }
  | { ok: false; retryable: boolean; code: string };

export type MediaDownloader = { download(mediaId: string, maxBytes: number): Promise<DownloadResult> };

const DEFAULT_TIMEOUT_MS = 15_000;

type Failure = { ok: false; retryable: boolean; code: string };
const fail = (code: string, retryable: boolean): Failure => ({ ok: false, retryable, code });
/** One of our failures (a Response also has `ok: false` when it failed, so tell them apart first). */
const isFailure = (value: unknown): value is Failure =>
  !(value instanceof Response) && !Buffer.isBuffer(value) && typeof value === "object" && value !== null && "code" in value;

/** The downloader for the configured app (env), or null when WhatsApp is not configured. */
export function defaultMediaDownloader(): MediaDownloader | null {
  if (!whatsappConfigured() || !env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_GRAPH_VERSION) return null;
  return metaMediaDownloader({ accessToken: env.WHATSAPP_ACCESS_TOKEN, graphVersion: env.WHATSAPP_GRAPH_VERSION });
}

/** A failed response as a code: Meta's error code when the body has one, else http_<status>. */
async function httpFailure(response: Response): Promise<Failure> {
  const payload = (await response.json().catch(() => null)) as { error?: { code?: unknown } } | null;
  const retryable = response.status >= 500 || response.status === 429;
  const metaCode = payload?.error?.code;
  if (!retryable && (typeof metaCode === "number" || (typeof metaCode === "string" && /^\d+$/.test(metaCode)))) {
    return fail(String(metaCode), false);
  }
  return fail(`http_${response.status}`, retryable);
}

/** Reads the body, giving up as soon as it passes `maxBytes`. */
async function readCapped(response: Response, maxBytes: number): Promise<Buffer | Failure> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return fail("too_large", false);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * The Graph API downloader. One timer (default 15 s) covers the lookup and the download. A 404 on the file
 * URL (expired) gets one fresh lookup. file_size over `maxBytes`, or a body that grows past it → too_large
 * (permanent); a type outside the allow-list → bad_mime (permanent); a non-https URL → invalid_response.
 * 5xx/429/timeout/network are retryable; other Meta errors (190 token, 100 bad id…) are permanent.
 */
export function metaMediaDownloader(opts: {
  accessToken: string;
  graphVersion: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): MediaDownloader {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers = { Authorization: `Bearer ${opts.accessToken}` };

  return {
    async download(mediaId, maxBytes) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const get = async (url: string): Promise<Response | Failure> => {
        try {
          return await fetchFn(url, { headers, signal: controller.signal });
        } catch {
          return fail(timedOut ? "timeout" : "network", true);
        }
      };

      const lookup = async (): Promise<{ url: string; mimeType: string } | Failure> => {
        const response = await get(`https://graph.facebook.com/${opts.graphVersion}/${encodeURIComponent(mediaId)}`);
        if (isFailure(response)) return response;
        if (!response.ok) return httpFailure(response);
        const info = (await response.json().catch(() => null)) as { url?: unknown; mime_type?: unknown; file_size?: unknown } | null;
        if (typeof info?.url !== "string" || typeof info.mime_type !== "string") return fail("invalid_response", false);
        if (typeof info.file_size === "number" && info.file_size > maxBytes) return fail("too_large", false);
        const mimeType = baseMime(info.mime_type);
        if (!MEDIA_MIME_ALLOW.has(mimeType)) return fail("bad_mime", false);
        if (!info.url.startsWith("https://")) return fail("invalid_response", false);
        return { url: info.url, mimeType };
      };

      try {
        for (let attempt = 1; ; attempt++) {
          const found = await lookup();
          if (isFailure(found)) return found;
          const response = await get(found.url);
          if (isFailure(response)) return response;
          if (response.status === 404) {
            await response.body?.cancel().catch(() => undefined);
            if (attempt < 2) continue; // the URL expired: ask Meta for a fresh one, once
            return fail("http_404", true);
          }
          if (!response.ok) return await httpFailure(response);
          const body = await readCapped(response, maxBytes).catch(() => fail(timedOut ? "timeout" : "network", true));
          if (isFailure(body)) return body;
          return { ok: true, bytes: body, mimeType: found.mimeType, sizeBytes: body.length };
        }
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
