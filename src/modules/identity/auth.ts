import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { sendEmail } from "@/shared/email/send";
import { WORKSPACE_TEMPLATES } from "@/modules/crm/templates";
import { googleProvider } from "@/modules/identity/google";
import { invitationTemplate, resetPasswordTemplate, verifyEmailTemplate } from "@/shared/email/templates";
import { z } from "zod";
import { DEFAULT_LOCALE, isLocale, SUPPORTED_LOCALES, type Locale } from "@/shared/i18n/config";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { proxyTrustWarning } from "@/shared/security/client-ip";

// Loud startup warning: without TRUST_PROXY in production, sign-in rate limits are shared by everyone.
const ipTrustProblem = proxyTrustWarning(env);
if (ipTrustProblem) logger.warn(ipTrustProblem);

/** Better Auth's callback user type omits our additional `locale` field, so read it defensively. */
function localeOf(user: object): Locale {
  const locale = (user as { locale?: unknown }).locale;
  return isLocale(locale) ? locale : DEFAULT_LOCALE;
}

const SEVEN_DAYS_IN_SECONDS = 7 * 24 * 60 * 60;

/**
 * Better Auth server instance: identity, sessions, verification, password reset, rate limits,
 * and workspaces (the organization plugin). Call it through src/modules/* functions, not from UI code.
 */
export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  database: prismaAdapter(prisma, { provider: "postgresql" }),

  user: {
    additionalFields: {
      // Settable only to a supported language (validated), so Better Auth's update-user keeps caches fresh.
      locale: {
        type: "string",
        required: false,
        defaultValue: DEFAULT_LOCALE,
        input: true,
        validator: { input: z.enum(SUPPORTED_LOCALES) },
      },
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

  // Google sign-in is enabled only when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
  // Google confirms the email itself, so these users skip our verification email.
  socialProviders: googleProvider(env),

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

  databaseHooks: {
    session: {
      create: {
        // A new session (sign-in, verification link) starts in the user's most recently joined workspace,
        // so returning users land on their dashboard instead of the "create workspace" screen.
        before: async (session) => {
          const membership = await prisma.member.findFirst({
            where: { userId: session.userId },
            orderBy: { createdAt: "desc" },
            select: { organizationId: true },
          });
          if (!membership) return;
          return { data: { ...session, activeOrganizationId: membership.organizationId } };
        },
      },
    },
  },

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

  plugins: [
    // Workspaces. Better Auth roles: "owner" = app owner, "member" = app staff. "admin" is never assigned.
    organization({
      creatorRole: "owner",
      invitationExpiresIn: SEVEN_DAYS_IN_SECONDS,
      cancelPendingInvitationsOnReInvite: true,
      disableOrganizationDeletion: true, // workspace deletion is out of scope; defence in depth behind the route block
      schema: {
        organization: {
          additionalFields: {
            country: { type: "string", required: false, defaultValue: "SA" },
            timezone: { type: "string", required: false, defaultValue: "Asia/Riyadh" },
            defaultLocale: { type: "string", required: false, defaultValue: DEFAULT_LOCALE },
            template: {
              type: "string",
              required: false,
              defaultValue: "GENERAL",
              validator: { input: z.enum(WORKSPACE_TEMPLATES) },
            },
          },
        },
      },
      sendInvitationEmail: async ({ email, organization: workspace, invitation, inviter }) => {
        const locale = localeOf({ locale: (workspace as { defaultLocale?: unknown }).defaultLocale });
        const url = `${env.BETTER_AUTH_URL}/invite/${invitation.id}`;
        await sendEmail({
          to: email,
          ...invitationTemplate(locale, { workspaceName: workspace.name, inviterName: inviter.user.name, url }),
        });
      },
    }),
    nextCookies(), // must stay last
  ],
});
