import pino from "pino";
import { env } from "@/shared/config/env";

/**
 * Keys that must never appear in logs: credentials, personal data (emails, phones)
 * and message content (may contain health or other sensitive information).
 * Listed at the top level and up to two levels deep, since pino's redaction
 * wildcards match exactly one level each.
 */
const SENSITIVE_KEYS = ["password", "token", "secret", "email", "phone", "body", "cookie", "authorization"];

export const REDACT_PATHS: string[] = SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]);

export function createLogger(destination?: pino.DestinationStream, level: string = env.LOG_LEVEL): pino.Logger {
  const options: pino.LoggerOptions = {
    level,
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    base: undefined, // no pid/hostname noise; add service metadata explicitly when needed
  };

  if (destination) return pino(options, destination);

  if (env.NODE_ENV === "development") {
    return pino({ ...options, transport: { target: "pino-pretty", options: { colorize: true } } });
  }

  return pino(options);
}

export const logger: pino.Logger = createLogger();
