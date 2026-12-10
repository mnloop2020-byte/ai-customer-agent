import { randomUUID } from "node:crypto";
import type { OpeningHours } from "@/modules/agent/hours";
import { createKnowledgeItem, type KnowledgeItemInput } from "@/modules/agent/knowledge";
import { saveAgentProfile } from "@/modules/agent/settings";
import { createQuickReply } from "@/modules/inbox/quick-replies";
import { createAppointmentRequest } from "@/modules/crm/appointments";
import { createContact, setAssignee, setNextStep } from "@/modules/crm/contacts";
import { openLead, setLeadStatus, updateLeadDetails } from "@/modules/crm/leads";
import { addNote } from "@/modules/crm/notes";
import { resolvePublicChat, startVisitorChat } from "@/modules/messaging/visitor";
import { setWebChatEnabled } from "@/modules/messaging/web-chat-settings";
import { auth } from "@/modules/identity/auth";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { acceptInvitation, inviteMember, listMembers } from "@/modules/workspaces/members";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";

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
    webChat: true,
    catalog: true,
  },
  {
    name: "مكتب الرياض العقاري",
    template: "REAL_ESTATE",
    owner: { email: SEED_ACCOUNTS.realEstateOwner, name: "خالد الدوسري" },
    staff: { email: SEED_ACCOUNTS.realEstateStaff, name: "نورة المسوّقة" },
    webChat: false,
    catalog: false,
  },
] as const;

type DemoCustomer = {
  name: string;
  phone?: string;
  email?: string;
  lead: { title: string; value?: number; status: "NEW" | "QUALIFIED" | "CONVERTED" | "LOST"; lostReason?: string };
  staffFacts?: Record<string, string | number>;
  agentFacts?: Record<string, string | number>;
  note?: string;
  nextStepToday?: string;
  assignStaff?: boolean;
  appointment?: { service: string; preferredTimeText: string };
};

/** Demo customers per workspace (dev only). Phones are fictional. */
const DEMO: Record<(typeof WORKSPACES)[number]["template"], DemoCustomer[]> = {
  CLINIC: [
    {
      name: "سارة العتيبي",
      phone: "0551234567",
      lead: { title: "تقويم أسنان", value: 8500, status: "QUALIFIED" },
      agentFacts: { service: "تقويم أسنان" },
      staffFacts: { preferredTime: "مساءً بعد الساعة 5" },
      note: "تفضّل التواصل بعد الساعة 5، تعمل صباحاً.",
      nextStepToday: "اتصل بها لتأكيد سعر التقويم",
      assignStaff: true,
      appointment: { service: "تقويم أسنان (استشارة)", preferredTimeText: "الأحد مساءً" },
    },
    { name: "محمد القحطاني", phone: "0509876543", lead: { title: "تبييض", status: "NEW" } },
    { name: "نورة الشمري", phone: "0542223344", lead: { title: "تنظيف", value: 350, status: "CONVERTED" }, assignStaff: true },
    { name: "عبدالله الدوسري", email: "abdullah@example.test", lead: { title: "زراعة", value: 12000, status: "LOST", lostReason: "اختار عيادة أقرب لمنزله" } },
  ],
  REAL_ESTATE: [
    {
      name: "فهد العنزي",
      phone: "0501112233",
      lead: { title: "شقة للإيجار شمال الرياض", value: 60000, status: "QUALIFIED" },
      agentFacts: { propertyType: "apartment", dealType: "rent" },
      staffFacts: { area: "حي الملقا", budget: 60000 },
      note: "يحتاج 3 غرف، ويفضّل الدور الأرضي.",
      nextStepToday: "إرسال 3 خيارات شقق",
      assignStaff: true,
    },
    { name: "ريم الحربي", phone: "0561110099", lead: { title: "فيلا للبيع", value: 2500000, status: "CONVERTED" } },
    { name: "سلطان المطيري", phone: "0533334444", lead: { title: "أرض تجارية", value: 900000, status: "LOST", lostReason: "الميزانية أقل من المعروض" } },
  ],
};

export const DEMO_CUSTOMERS = DEMO.CLINIC.length + DEMO.REAL_ESTATE.length;

/** The website visitor seeded in each workspace with Web Chat on (one: the clinic). */
const DEMO_VISITOR = { name: "ريم من الموقع", body: "السلام عليكم، هل عندكم موعد لتبييض الأسنان هذا الأسبوع؟ وكم السعر؟" };
export const DEMO_WEB_VISITORS = WORKSPACES.filter((w) => w.webChat).length;

/** The clinic's demo catalog (the agent answers from it once the owner turns the agent on). */
const DEMO_PROFILE = {
  businessDescription:
    "عيادة أسنان في الرياض: تنظيف وتبييض وتقويم وحشوات. الحجز عبر محادثة الموقع أو الهاتف، ونرد خلال ساعات العمل.",
  openingHours: {
    sun: [{ open: "09:00", close: "21:00" }],
    mon: [{ open: "09:00", close: "21:00" }],
    tue: [{ open: "09:00", close: "21:00" }],
    wed: [{ open: "09:00", close: "21:00" }],
    thu: [{ open: "09:00", close: "21:00" }],
    fri: [],
    sat: [{ open: "16:00", close: "22:00" }],
  } satisfies OpeningHours,
  alwaysOpen: false,
};

const DEMO_CATALOG: KnowledgeItemInput[] = [
  { kind: "SERVICE", title: "تبييض", body: "جلسة تبييض في العيادة، مدتها ساعة تقريباً.", price: { amount: "800" } },
  { kind: "SERVICE", title: "تنظيف", body: "تنظيف وتلميع مع فحص.", price: { amount: "350" } },
  { kind: "SERVICE", title: "تقويم الأسنان", body: "يحدد الطبيب نوع التقويم والمدة بعد الكشف.", price: { amount: "8000", from: true } },
  { kind: "BRANCH", title: "فرع حي الياسمين", body: "الرياض، حي الياسمين، طريق الملك عبدالعزيز. يوجد مواقف أمام العيادة." },
  { kind: "POLICY", title: "إلغاء المواعيد", body: "يمكن إلغاء الموعد أو تغييره دون رسوم إذا أبلغتنا قبل الموعد بيوم على الأقل." },
  { kind: "FAQ", title: "هل يوجد مواقف سيارات؟", body: "نعم، المواقف مجانية أمام العيادة." },
  { kind: "FAQ", title: "هل تقبلون الدفع بالبطاقة؟", body: "نعم، نقبل مدى والبطاقات الائتمانية والدفع النقدي." },
];

/** What the agent could not have answered from the catalog: availability is not in it. */
const DEMO_QUESTION = "هل يوجد موعد لتبييض الأسنان هذا الأسبوع؟";

/**
 * Profile, hours and catalog through the agent module (same rules as the screens), then one open
 * unanswered question on the demo visitor's message. Skipped when the workspace already has items.
 * The agent stays off: turning it on needs an OpenRouter key and is the owner's decision.
 */
async function seedCatalog(ownerHeaders: Headers, workspaceId: string): Promise<void> {
  const db = scopedDb({ workspaceId });
  if ((await db.knowledgeItem.count()) === 0) {
    await saveAgentProfile(ownerHeaders, DEMO_PROFILE);
    for (const item of DEMO_CATALOG) await createKnowledgeItem(ownerHeaders, item);
  }
  if ((await db.unansweredQuestion.count()) > 0) return;
  const message = await db.message.findFirst({
    where: { direction: "INBOUND", senderType: "CONTACT", conversation: { channel: "WEB_CHAT" } },
    orderBy: { createdAt: "asc" },
    select: { id: true, conversationId: true },
  });
  if (!message) return;
  await db.unansweredQuestion.create({
    data: { workspaceId, conversationId: message.conversationId, messageId: message.id, question: DEMO_QUESTION },
  });
}

/** The clinic's demo saved replies (inbox composer, Part 4a). */
const DEMO_QUICK_REPLIES = [
  { title: "ترحيب", body: "حياك الله في عيادة النخبة لطب الأسنان، كيف نقدر نخدمك؟" },
  { title: "الموقع", body: "فرعنا في الرياض، حي الياسمين، طريق الملك عبدالعزيز. يوجد مواقف أمام العيادة." },
  { title: "سنعود إليك", body: "شكراً لتواصلك، بنتأكد ونرجع لك قريباً إن شاء الله." },
];

/** Adds the demo saved replies through the inbox module. Skipped when the workspace has any. */
async function seedQuickReplies(ownerHeaders: Headers, workspaceId: string): Promise<void> {
  if ((await scopedDb({ workspaceId }).quickReply.count()) > 0) return;
  for (const reply of DEMO_QUICK_REPLIES) await createQuickReply(ownerHeaders, reply);
}

/**
 * Turns Web Chat on and adds one visitor whose first message awaits a reply, through the same functions
 * the public page uses. Skipped when the workspace already has a website visitor.
 */
async function seedWebChat(ownerHeaders: Headers, workspaceId: string): Promise<void> {
  await setWebChatEnabled(ownerHeaders, true); // no-op when already on
  const visitors = await scopedDb({ workspaceId }).contactIdentity.count({ where: { kind: "WEB_VISITOR" } });
  if (visitors > 0) return;
  const { slug } = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { slug: true } });
  const scope = await resolvePublicChat(slug);
  if (!scope) throw new Error("Web Chat should be on after enabling it");
  await startVisitorChat(scope, { token: null, ...DEMO_VISITOR, clientMessageId: randomUUID(), ip: "seed" });
}

/** Adds the demo customers through the CRM module (same rules as the screens). Skipped if the workspace has any. */
async function seedCustomers(ownerHeaders: Headers, customers: DemoCustomer[]): Promise<void> {
  const ctx = await requireWorkspaceContext(ownerHeaders);
  if ((await scopedDb(ctx).contact.count()) > 0) return;
  const staff = (await listMembers(ownerHeaders)).find((m) => m.role === "staff");

  for (const c of customers) {
    const { contactId } = await createContact(ownerHeaders, { displayName: c.name, phone: c.phone, email: c.email });
    const { leadId } = await openLead(ownerHeaders, contactId, { title: c.lead.title, valueAmount: c.lead.value });
    if (c.agentFacts) await updateLeadDetails(ownerHeaders, leadId, c.agentFacts, { type: "AGENT", ref: "demo" });
    if (c.staffFacts) await updateLeadDetails(ownerHeaders, leadId, c.staffFacts, { type: "STAFF" });
    if (c.appointment) await createAppointmentRequest(ownerHeaders, contactId, { ...c.appointment, leadId, source: "AGENT" });
    if (c.lead.status !== "NEW") await setLeadStatus(ownerHeaders, leadId, c.lead.status, c.lead.lostReason);
    if (c.note) await addNote(ownerHeaders, contactId, c.note);
    if (c.nextStepToday) await setNextStep(ownerHeaders, contactId, { text: c.nextStepToday, dueAt: new Date() });
    if (c.assignStaff && staff) await setAssignee(ownerHeaders, contactId, staff.memberId);
  }
}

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
 * Two demo workspaces (clinic, real-estate office), each with an owner, a staff member and demo customers.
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
    let workspaceId: string;
    if (existing) {
      // Workspaces seeded before templates existed get their business type set.
      await prisma.organization.update({ where: { id: existing.id }, data: { template: ws.template } });
      workspaceId = existing.id;
    } else {
      workspaceId = (await createWorkspace(ownerHeaders, { name: ws.name, template: ws.template })).id;
      const { invitationId } = await inviteMember(ownerHeaders, { email: ws.staff.email });
      await acceptInvitation(staffHeaders, invitationId);
    }
    // CRM functions write to the session's active workspace; a fresh sign-in may pick another one the
    // owner created, so name the seeded workspace explicitly.
    await switchWorkspace(ownerHeaders, workspaceId);
    await seedCustomers(ownerHeaders, DEMO[ws.template]);
    if (ws.webChat) await seedWebChat(ownerHeaders, workspaceId);
    if (ws.catalog) await seedCatalog(ownerHeaders, workspaceId);
    if (ws.catalog) await seedQuickReplies(ownerHeaders, workspaceId);
  }
}
