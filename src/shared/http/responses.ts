import { AppError, toHttpResponse } from "@/shared/errors/app-error";
import { PayloadTooLargeError } from "@/shared/http/read-json";

/** Marks a response as personal and never cacheable (browser, proxies or CDN). */
export function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/** A thrown error as a no-store JSON response: 413 for oversized bodies, Retry-After on 429. */
export function errorResponse(error: unknown): Response {
  if (error instanceof PayloadTooLargeError) {
    return noStore(Response.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 }));
  }
  const response = toHttpResponse(error);
  if (error instanceof AppError && error.code === "RATE_LIMITED" && /^\d+$/.test(error.message)) {
    response.headers.set("Retry-After", error.message);
  }
  return noStore(response);
}

/** A JSON success response that is never cached. */
export function jsonNoStore(body: unknown, init?: ResponseInit): Response {
  return noStore(Response.json(body, init));
}

/** "?after=N" as a non-negative integer; anything else → VALIDATION. */
export function afterParam(request: Request): number {
  const raw = new URL(request.url).searchParams.get("after") ?? "0";
  if (!/^\d{1,9}$/.test(raw)) throw new AppError("VALIDATION");
  return Number(raw);
}

/** The value of one cookie from the request's Cookie header, or null. */
export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}
