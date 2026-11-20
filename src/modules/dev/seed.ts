import { auth } from "@/modules/identity/auth";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";

/** Development accounts (never created in production). All use SEED_PASSWORD. */
export const SEED_ACCOUNTS = {
  clinicOwner: "owner.clinic@example.test",
  clinicStaff: "staff.clinic@example.test",
  realEstateOwner: "owner.realestate@example.test",
  realEstateStaff: "staff.realestate@example.test",
} as const;

export const SEED_PASSWORD = "dev-password-123";

const WORKSPACES = [
  {
    name: "عيادة النخبة لطب الأسنان",
    template: "CLINIC",
    owner: { email: SEED_ACCOUNTS.clinicOwner, name: "سارة العتيبي" },
    staff: { email: SEED_ACCOUNTS.clinicStaff, name: "أحمد الاستقبال" },
  },
  {
    name: "مكتب الرياض العقاري",
    template: "REAL_ESTATE",
    owner: { email: SEED_ACCOUNTS.realEstateOwner, name: "خالد الدوسري" },
    staff: { email: SEED_ACCOUNTS.realEstateStaff, name: "نورة المسوّقة" },
  },
] as const;

function cookieHeaders(response: Headers): Headers {
  return new Headers({ cookie: response.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
}

/** Creates (or reuses) a verified account and returns signed-in request headers. */
async function ensureVerifiedUser(email: string, name: string): Promise<Headers> {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (!existing) {
    await auth.api.signUpEmail({ body: { email, name, password: SEED_PASSWORD } });
  }
  await prisma.user.update({ where: { email }, data: { emailVerified: true } });
  const { headers } = await auth.api.signInEmail({ body: { email, password: SEED_PASSWORD }, returnHeaders: true });
  return cookieHeaders(headers);
}

/**
 * Two demo workspaces (clinic, real-estate office), each with an owner and a staff member.
 * Goes through the same module functions as real users. Safe to run repeatedly.
 */
export async function seedDevelopment(opts: { nodeEnv?: string } = {}): Promise<void> {
  if ((opts.nodeEnv ?? env.NODE_ENV) === "production") {
    throw new Error("Refusing to seed demo data in production");
  }

  for (const ws of WORKSPACES) {
    const ownerHeaders = await ensureVerifiedUser(ws.owner.email, ws.owner.name);
    const staffHeaders = await ensureVerifiedUser(ws.staff.email, ws.staff.name);

    const existing = await prisma.organization.findFirst({
      where: { name: ws.name, members: { some: { user: { email: ws.owner.email }, role: "owner" } } },
      select: { id: true },
    });
    if (existing) {
      // Workspaces seeded before templates existed get their business type set.
      await prisma.organization.update({ where: { id: existing.id }, data: { template: ws.template } });
      continue;
    }

    await createWorkspace(ownerHeaders, { name: ws.name, template: ws.template });
    const { invitationId } = await inviteMember(ownerHeaders, { email: ws.staff.email });
    await acceptInvitation(staffHeaders, invitationId);
  }
}
