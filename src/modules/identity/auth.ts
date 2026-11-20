import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { sendEmail } from "@/shared/email/send";
import { resetPasswordTemplate, verifyEmailTemplate } from "@/shared/email/templates";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/shared/i18n/config";
import { redis } from "@/shared/redis/client";

/** Better Auth's callback user type omits our additional `locale` field, so read it defensively. */
function localeOf(user: object): Locale {
  const locale = (user as { locale?: unknown }).locale;
  return isLocale(locale) ? locale : DEFAULT_LOCALE;
}

/**
 * Better Auth server instance: identity, sessions, verification, password reset, rate limits.
 * Workspaces (organization plugin) are added in src/modules/workspaces (Task 8).
 */
export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  database: prismaAdapter(prisma, { provider: "postgresql" }),

  user: {
    additionalFields: {
      locale: { type: "string", required: false, defaultValue: DEFAULT_LOCALE, input: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 10,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({ to: user.email, ...resetPasswordTemplate(localeOf(user), url) });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({ to: user.email, ...verifyEmailTemplate(localeOf(user), url) });
    },
  },

  // Redis speeds up session lookups and holds rate-limit counters across instances.
  // Sessions are still written to PostgreSQL, the source of truth.
  secondaryStorage: {
    get: (key) => redis.get(key),
    getAndDelete: (key) => redis.getdel(key),
    increment: async (key, ttl) => {
      const results = await redis.multi().incr(key).expire(key, ttl, "NX").exec();
      const [error, value] = results?.[0] ?? [new Error("increment aborted"), null];
      if (error) throw error;
      return Number(value);
    },
    set: async (key, value, ttl) => {
      if (ttl) await redis.set(key, value, "EX", ttl);
      else await redis.set(key, value);
    },
    delete: async (key) => {
      await redis.del(key);
    },
  },
  session: { storeSessionInDatabase: true },

  rateLimit: {
    enabled: true,
    storage: "secondary-storage",
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 5 },
      "/request-password-reset": { window: 300, max: 3 },
      "/send-verification-email": { window: 300, max: 3 },
    },
  },

  advanced: {
    // Forwarding headers are trusted only behind a known proxy (same rule as getClientIp).
    ipAddress: { ipAddressHeaders: env.TRUST_PROXY ? ["x-forwarded-for", "x-real-ip"] : [] },
  },

  plugins: [nextCookies()], // must stay last
});
