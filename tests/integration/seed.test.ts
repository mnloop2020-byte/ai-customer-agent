import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { DEMO_CUSTOMERS, DEMO_WEB_VISITORS, SEED_ACCOUNTS, SEED_PASSWORD, seedDevelopment } from "@/modules/dev/seed";
import { listQuickReplies } from "@/modules/inbox/quick-replies";
import { getAgentSettings } from "@/modules/agent/settings";
import { listKnowledgeItems } from "@/modules/agent/knowledge";
import { listOpenUnanswered } from "@/modules/agent/unanswered";
import { getContactConversation } from "@/modules/messaging/staff";
import { getWebChatSettings } from "@/modules/messaging/web-chat-settings";
import { listAppointmentRequests } from "@/modules/crm/appointments";
import { listContacts } from "@/modules/crm/contacts";
import { getWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter, simulateOutsideRequest } from "../helpers/after-queue";
import { signIn } from "../helpers/auth";

beforeEach(async () => {
  clearAfter();
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("seedDevelopment", () => {
  test("creates a clinic and a real-estate office, each with a verified owner and staff", async () => {
    await seedDevelopment();
    expect(await prisma.organization.count()).toBe(2);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.user.count({ where: { emailVerified: false } })).toBe(0);

    const ownerHeaders = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect(await getWorkspaceContext(ownerHeaders)).toMatchObject({ role: "owner" });
    const staffHeaders = await signIn(SEED_ACCOUNTS.realEstateStaff, SEED_PASSWORD);
    expect(await getWorkspaceContext(staffHeaders)).toMatchObject({ role: "staff" });
  });

  test("is idempotent: running it twice changes nothing", async () => {
    await seedDevelopment();
    await seedDevelopment();
    expect(await prisma.organization.count()).toBe(2);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.member.count()).toBe(4);
    expect(await prisma.contact.count()).toBe(DEMO_CUSTOMERS + DEMO_WEB_VISITORS);
    expect(await prisma.lead.count()).toBe(DEMO_CUSTOMERS);
    expect(await prisma.appointmentRequest.count()).toBe(1);
    expect(await prisma.conversation.count()).toBe(DEMO_WEB_VISITORS);
    expect(await prisma.message.count()).toBe(DEMO_WEB_VISITORS);
    expect(await prisma.auditLog.count({ where: { action: "webchat.enabled" } })).toBe(1);
  });

  test("the clinic has Web Chat on and one website visitor awaiting a reply; the office keeps it off", async () => {
    await seedDevelopment();
    const clinic = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect((await getWebChatSettings(clinic)).enabled).toBe(true);

    const list = await listContacts(clinic, { awaitingReply: true });
    expect(list.awaitingReplyCount).toBe(1);
    expect(list.items).toHaveLength(1);
    expect(list.items[0].webVisitor).toBe(true);
    const conversation = await getContactConversation(clinic, list.items[0].id);
    expect(conversation).toMatchObject({ channel: "WEB_CHAT", lastSeq: 1 });
    expect(conversation!.messages[0]).toMatchObject({ direction: "INBOUND", senderType: "CONTACT" });

    const office = await signIn(SEED_ACCOUNTS.realEstateOwner, SEED_PASSWORD);
    expect((await getWebChatSettings(office)).enabled).toBe(false);
  });

  test("adds demo customers to both workspaces: open, won and lost interests, facts, a note, a step due today", async () => {
    await seedDevelopment();
    for (const owner of [SEED_ACCOUNTS.clinicOwner, SEED_ACCOUNTS.realEstateOwner]) {
      const headers = await signIn(owner, SEED_PASSWORD);
      const list = await listContacts(headers, {});
      expect(list.counts.CONVERTED).toBeGreaterThanOrEqual(1);
      expect(list.counts.LOST).toBeGreaterThanOrEqual(1);
      expect(list.counts.NEW + list.counts.QUALIFIED).toBeGreaterThanOrEqual(1);
      expect(list.dueTodayCount).toBeGreaterThanOrEqual(1);
      const withFacts = await prisma.lead.count({ where: { contact: { id: { in: list.items.map((i) => i.id) } }, NOT: { details: { equals: {} } } } });
      expect(withFacts).toBeGreaterThanOrEqual(1);
    }
    const clinic = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect((await listAppointmentRequests(clinic)).pending).toHaveLength(1);
    expect(await prisma.contactNote.count()).toBeGreaterThanOrEqual(2);
  });

  test("customers go to the seeded workspace, not whichever one the owner has active", async () => {
    await seedDevelopment();
    const owner = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    const { id: personalId } = await createWorkspace(owner, { name: "Personal" }); // now active and newest

    await seedDevelopment();
    expect(await prisma.contact.count({ where: { workspaceId: personalId } })).toBe(0);
    expect(await prisma.contact.count()).toBe(DEMO_CUSTOMERS + DEMO_WEB_VISITORS);
  });

  test("the clinic has a demo catalog, opening hours and one open question; the agent stays off", async () => {
    await seedDevelopment();
    await seedDevelopment(); // idempotent
    const clinic = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);

    const settings = await getAgentSettings(clinic);
    expect(settings.enabled).toBe(false);
    expect(settings.alwaysOpen).toBe(false); // real hours, so the agent can be turned on (Part 4c)
    expect(settings.businessDescription).not.toBe("");
    expect(settings.openingHours).toEqual({
      sun: [{ open: "09:00", close: "21:00" }],
      mon: [{ open: "09:00", close: "21:00" }],
      tue: [{ open: "09:00", close: "21:00" }],
      wed: [{ open: "09:00", close: "21:00" }],
      thu: [{ open: "09:00", close: "21:00" }],
      fri: [],
      sat: [{ open: "16:00", close: "22:00" }],
    });

    const items = await listKnowledgeItems(clinic);
    const count = (kind: string) => items.filter((i) => i.kind === kind).length;
    expect(count("SERVICE")).toBeGreaterThanOrEqual(2);
    expect([count("BRANCH"), count("POLICY"), count("FAQ")]).toEqual([1, 1, 2]);
    expect(items.find((i) => i.title === "تبييض")?.price).toMatchObject({ amount: "800", currency: "SAR" });

    const questions = await listOpenUnanswered(clinic);
    expect(questions).toHaveLength(1);
    const visitor = (await listContacts(clinic, { awaitingReply: true })).items[0];
    expect(questions[0].contactId).toBe(visitor.id);

    // The office gets no catalog.
    const office = await signIn(SEED_ACCOUNTS.realEstateOwner, SEED_PASSWORD);
    expect(await listKnowledgeItems(office)).toEqual([]);
  });

  test("seed: the clinic has 3 saved replies; running the seed twice keeps 3", async () => {
    await seedDevelopment();
    await seedDevelopment();
    const clinic = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect(await listQuickReplies(clinic)).toHaveLength(3);
    const office = await signIn(SEED_ACCOUNTS.realEstateOwner, SEED_PASSWORD);
    expect(await listQuickReplies(office)).toEqual([]);
  });

  test("runs from the command line on an empty database (after() is unavailable outside a request)", async () => {
    simulateOutsideRequest(true);
    await seedDevelopment();
    expect(await prisma.message.count()).toBe(DEMO_WEB_VISITORS);
  });

  test("refuses to run in production", async () => {
    await expect(seedDevelopment({ nodeEnv: "production" })).rejects.toThrow(/production/i);
    expect(await prisma.user.count()).toBe(0);
  });
});
