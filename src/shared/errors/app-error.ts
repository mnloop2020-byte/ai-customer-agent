import { logger } from "@/shared/logging/logger";

export type AppErrorCode = "UNAUTHENTICATED" | "NOT_FOUND" | "FORBIDDEN" | "VALIDATION" | "RATE_LIMITED" | "CONFLICT" | "WINDOW_CLOSED";

const STATUS: Record<AppErrorCode, number> = {
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  VALIDATION: 422,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  /** WhatsApp: the customer's 24-hour window is closed, so a free-form message cannot be sent. */
  WINDOW_CLOSED: 409,
};

/** An expected failure with a stable code that the UI translates. Never carries user data in `message`. */
export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message?: string) {
    super(message ?? code);
    this.name = "AppError";
    this.code = code;
  }
}

/** Converts any thrown value into an HTTP response. Unexpected errors are logged and hidden from the client. */
export function toHttpResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json({ error: error.code }, { status: STATUS[error.code] });
  }
  logger.error({ err: error }, "unhandled error");
  return Response.json({ error: "INTERNAL" }, { status: 500 });
}
