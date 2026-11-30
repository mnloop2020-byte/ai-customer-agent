import { AppError } from "@/shared/errors/app-error";

/** A request body larger than the endpoint accepts (→ 413). */
export class PayloadTooLargeError extends Error {
  constructor() {
    super("PAYLOAD_TOO_LARGE");
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Reads a JSON body of at most `maxBytes`. The declared Content-Length is checked first, then the bytes
 * actually streamed (the header can be absent or wrong), so an oversized body is never fully buffered
 * or parsed. Too large → PayloadTooLargeError; not JSON → AppError("VALIDATION").
 */
export async function readJsonBody(request: Request, maxBytes = 16384): Promise<unknown> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new PayloadTooLargeError();
  if (!request.body) throw new AppError("VALIDATION");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new PayloadTooLargeError();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError("VALIDATION");
  }
}
