import { z } from "zod";

/** Empty strings in .env files mean "not set" for optional values. */
const optionalString = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

/** OpenRouter host slugs ("inceptron/fp4, doubleword/fp8/eu") → a list; not set → []. */
const hostList = z
  .string()
  .default("")
  .transform((v) => (v === "" ? [] : v.split(",").map((slug) => slug.trim())))
  .pipe(z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)*$/)));

const STT_KEYS = ["STT_BASE_URL", "STT_API_KEY", "STT_MODEL"] as const;

const WHATSAPP_KEYS = ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_GRAPH_VERSION"] as const;

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  EMAIL_TRANSPORT: z.enum(["smtp", "memory"]),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  EMAIL_FROM: z.string().min(1),
  TRUST_PROXY: booleanString,
  LOG_LEVEL: z.string().default("info"),
  // AI provider (Part 5a). Without a key the agent cannot be turned on; the model is then required.
  OPENROUTER_API_KEY: optionalString,
  OPENROUTER_MODEL: optionalString,
  // The only companies allowed to run the model, first choice first. Empty → any host may receive customer messages.
  OPENROUTER_PROVIDERS: hostList,
  // Web Push (Part 4b): all three or none. None → Push is unavailable; email and in-app alerts still work.
  // Generate with `npx web-push generate-vapid-keys`. The subject is a mailto: or https: contact for push services.
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  // WhatsApp Cloud API (Part 3b): all four or none. None → WhatsApp is "not configured" (webhook 404, nothing sent).
  // GRAPH_VERSION is Meta's Graph API version, e.g. v23.0.
  WHATSAPP_APP_SECRET: optionalString,
  WHATSAPP_VERIFY_TOKEN: optionalString,
  WHATSAPP_ACCESS_TOKEN: optionalString,
  WHATSAPP_GRAPH_VERSION: optionalString,
  // Bearer secret of the per-minute sweep route (/api/internal/sweep). Absent → the route answers 404.
  CRON_SECRET: optionalString,
  // Media files (Part 3d): where WhatsApp images and voice notes are kept. Only "local" exists today
  // (a git-ignored folder); an S3-compatible driver comes with the hosting decision.
  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  STORAGE_LOCAL_DIR: z.preprocess((v) => (v === "" ? undefined : v), z.string().default("./storage")),
  // Voice-to-text (Part 3d): an OpenAI-compatible /audio/transcriptions endpoint (Groq, OpenRouter…).
  // All three or none. None → voice notes are not transcribed (the agent asks the customer to write).
  STT_BASE_URL: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
  STT_API_KEY: optionalString,
  STT_MODEL: optionalString,
}).superRefine((value, ctx) => {
  if (value.OPENROUTER_API_KEY && !value.OPENROUTER_MODEL) {
    ctx.addIssue({ code: "custom", path: ["OPENROUTER_MODEL"], message: "required when OPENROUTER_API_KEY is set" });
  }
  const vapid = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"] as const;
  const missing = vapid.filter((key) => !value[key]);
  if (missing.length > 0 && missing.length < vapid.length) {
    for (const key of missing) ctx.addIssue({ code: "custom", path: [key], message: "VAPID keys are all set or none" });
  }
  if (value.VAPID_SUBJECT && !/^(mailto:|https:\/\/)/.test(value.VAPID_SUBJECT)) {
    ctx.addIssue({ code: "custom", path: ["VAPID_SUBJECT"], message: "must start with mailto: or https://" });
  }
  const whatsapp = WHATSAPP_KEYS;
  const missingWhatsApp = whatsapp.filter((key) => !value[key]);
  if (missingWhatsApp.length > 0 && missingWhatsApp.length < whatsapp.length) {
    for (const key of missingWhatsApp) ctx.addIssue({ code: "custom", path: [key], message: "WhatsApp keys are all set or none" });
  }
  if (value.WHATSAPP_GRAPH_VERSION && !/^v\d+\.0$/.test(value.WHATSAPP_GRAPH_VERSION)) {
    ctx.addIssue({ code: "custom", path: ["WHATSAPP_GRAPH_VERSION"], message: "must look like v23.0" });
  }
  const missingStt = STT_KEYS.filter((key) => !value[key]);
  if (missingStt.length > 0 && missingStt.length < STT_KEYS.length) {
    for (const key of missingStt) ctx.addIssue({ code: "custom", path: [key], message: "STT keys are all set or none" });
  }
  if (value.CRON_SECRET !== undefined && value.CRON_SECRET.length < 32) {
    ctx.addIssue({ code: "custom", path: ["CRON_SECRET"], message: "must be at least 32 characters" });
  }
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validates environment variables. Throws one error that names every invalid key,
 * so a misconfigured deployment fails at startup instead of later with an obscure error.
 * Never includes the values themselves in the message (they may be secrets).
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((issue) => issue.path.filter((part) => typeof part === "string").join(".")))];
    throw new Error(`Invalid environment configuration: ${keys.join(", ")}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);

/** True when the WhatsApp Cloud API is configured (parseEnv guarantees all four keys or none). */
export function whatsappConfigured(e: Env = env): boolean {
  return WHATSAPP_KEYS.every((key) => Boolean(e[key]));
}

/** True when voice-to-text is configured (parseEnv guarantees all three STT keys or none). */
export function sttConfigured(e: Env = env): boolean {
  return STT_KEYS.every((key) => Boolean(e[key]));
}
