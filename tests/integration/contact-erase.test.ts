import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runAgentTurn } from "@/modules/agent/turn";
import { confirmAppointment, createAppointmentRequest } from "@/modules/crm/appointments";
import { recordConsent } from "@/modules/crm/consent";
import { contactDeletionSummary, deleteContact } from "@/modules/crm/erase";
import { openLead } from "@/modules/crm/leads";
import { addNote } from "@/modules/crm/notes";
import { prepareConversationMedia, prepareOne } from "@/modules/media/prepare";
import type { MediaStorage } from "@/modules/media/storage";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { clearAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel, unknown } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { fakeDownloader, fakeStt, tempStorage } from "../helpers/media";
import { wamid } from "../helpers/whatsapp";
import { resetDatabase, resetRedis } from "../setup/db";

const originalKey = env.OPENROUTER_API_KEY;
let store: Awaited<ReturnType<typeof tempStorage>>;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key"; // the agent can be turned on; no test calls a provider
  store = await tempStorage();
});
afterEach(async () => {
  env.OPENROUTER_API_KEY = originalKey;
  vi.restoreAllMocks();
  clearAfter();
  await store.cleanup();
});
afterAll(async () => {
  await redis.quit();
});

/** A clinic with a WhatsApp number, an owner and a staff member; the agent is on and always open. */
async function clinic(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `عيادة ${prefix}`, template: "CLINIC" });
  const { workspaceId } = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const { slug } = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId } });
  await linkWhatsAppNumber({ workspaceSlug: slug, phoneNumberId: `pn-${prefix}`, wabaId: "waba", displayPhoneNumber: "+90 212 000 0000" });
  const scope = (await resolveWhatsAppNumber(`pn-${prefix}`)) as WhatsAppScope;
  await enableAgent(owner.headers);
  return { owner: owner.headers, staff: staff.headers, workspaceId, scope };
}
type Clinic = Awaited<ReturnType<typeof clinic>>;

async function receive(b: Clinic, phone: string, name: string, kind: "TEXT" | "IMAGE" | "AUDIO" = "TEXT", text = "كم التبييض؟") {
  const received = await receiveMessage(b.scope, {
    kind: "message",
    phoneNumberId: b.scope.phoneNumberId,
    wamid: wamid(),
    timestamp: new Date(),
    bsuid: null,
    phone,
    profileName: name,
    contentType: kind,
    text: kind === "TEXT" ? text : "",
    media: kind === "TEXT" ? null : { kind, id: `m-${kind}-${phone}`, mimeType: kind === "IMAGE" ? "image/jpeg" : "audio/ogg", sha256: null },
  });
  clearAfter();
  const m = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, include: { conversation: true } });
  return { messageId: m.id, conversationId: m.conversationId, contactId: m.conversation.contactId };
}

const files = () => readdir(store.dir, { recursive: true }).then((all) => all.filter((f) => /[\\/]/.test(f)).map((f) => f.replaceAll("\\", "/")).sort());

/** A customer with something in every table that leads to a customer, and two stored files. */
async function fullCustomer(b: Clinic, phone: string, name: string) {
  const image = await receive(b, phone, name, "IMAGE");
  const voice = await receive(b, phone, name, "AUDIO");
  await prepareConversationMedia(b.workspaceId, image.conversationId, { downloader: fakeDownloader(), stt: fakeStt(), storage: store.storage });
  const question = await receive(b, phone, name, "TEXT", "هل عندكم مواقف؟");
  await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: question.messageId }, { model: fakeModel(() => unknown("سأتأكد من الفريق", "مواقف؟")) });
  const { contactId } = image;
  await openLead(b.owner, contactId, { title: "تبييض" });
  await addNote(b.staff, contactId, "تفضل المساء");
  await recordConsent(b.staff, contactId, "GRANTED", "MANUAL");
  const { requestId } = await createAppointmentRequest(b.staff, contactId, { service: "تبييض", preferredTimeText: "الأحد" });
  return { contactId, conversationId: image.conversationId, requestId, keys: [image, voice].map((m) => `${b.workspaceId}/${m.messageId}`).sort() };
}

/** Rows per table that belong to this workspace's customers. */
async function rows(workspaceId: string) {
  const where = { where: { workspaceId } };
  return {
    contact: await prisma.contact.count(where),
    identity: await prisma.contactIdentity.count(where),
    lead: await prisma.lead.count(where),
    appointment: await prisma.appointmentRequest.count(where),
    note: await prisma.contactNote.count(where),
    consent: await prisma.contactConsent.count(where),
    activity: await prisma.contactActivity.count(where),
    conversation: await prisma.conversation.count(where),
    message: await prisma.message.count(where),
    media: await prisma.messageMedia.count(where),
    question: await prisma.unansweredQuestion.count(where),
    run: await prisma.agentRun.count(where),
  };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("deleteContact", () => {
  test("removes every row and file of the customer, and nothing of anyone else's", async () => {
    const b = await clinic();
    const other = await clinic("b");
    const kept = await fullCustomer(b, "905550000002", "نورة");
    const before = await rows(b.workspaceId);
    const sara = await fullCustomer(b, "905550000001", "🌸 سارة 🌸");
    const elsewhere = await fullCustomer(other, "905550000001", "سارة");
    const otherBefore = await rows(other.workspaceId);
    expect(Object.values(before).every((n) => n > 0)).toBe(true); // every table is really covered
    expect(await files()).toEqual([...kept.keys, ...sara.keys, ...elsewhere.keys].sort());

    await deleteContact(b.owner, sara.contactId, "سارة", { storage: store.storage });

    expect(await rows(b.workspaceId)).toEqual(before);
    expect(await rows(other.workspaceId)).toEqual(otherBefore);
    expect(await files()).toEqual([...kept.keys, ...elsewhere.keys].sort());

    const audit = await prisma.auditLog.findMany({ where: { action: "contact.deleted" } });
    const { userId } = await requireWorkspaceContext(b.owner);
    expect(audit).toEqual([
      expect.objectContaining({ workspaceId: b.workspaceId, actorType: "USER", actorId: userId, entityType: "Contact", entityId: sara.contactId, metadata: null }),
    ]);
  });

  test("staff, another workspace's owner and a wrong name are refused, and nothing is deleted", async () => {
    const b = await clinic();
    const other = await clinic("b");
    const sara = await fullCustomer(b, "905550000001", "سارة");
    const before = await rows(b.workspaceId);
    const deps = { storage: store.storage };
    await expectAppError(deleteContact(b.staff, sara.contactId, "سارة", deps), "FORBIDDEN");
    await expectAppError(deleteContact(other.owner, sara.contactId, "سارة", deps), "NOT_FOUND");
    await expectAppError(deleteContact(b.owner, sara.contactId, "نورة", deps), "VALIDATION");
    await expectAppError(deleteContact(b.owner, sara.contactId, { not: "" } as unknown as string, deps), "VALIDATION");
    expect(await rows(b.workspaceId)).toEqual(before);
    expect(await files()).toEqual(sara.keys);
    expect(await prisma.auditLog.count({ where: { action: "contact.deleted" } })).toBe(0);
  });

  test("a file that cannot be deleted keeps the customer; the next attempt succeeds", async () => {
    const b = await clinic();
    const sara = await fullCustomer(b, "905550000001", "سارة");
    const before = await rows(b.workspaceId);
    const broken: MediaStorage = {
      ...store.storage,
      delete: (key) => (key === sara.keys[1] ? Promise.reject(new Error("disk")) : store.storage.delete(key)),
    };
    await expect(deleteContact(b.owner, sara.contactId, "سارة", { storage: broken })).rejects.toThrow("disk");
    expect(await rows(b.workspaceId)).toEqual(before);

    await deleteContact(b.owner, sara.contactId, "سارة", { storage: store.storage });
    expect(await prisma.contact.count({ where: { workspaceId: b.workspaceId } })).toBe(0);
    expect(await files()).toEqual([]);
  });

  test("deleted twice at once: one succeeds, the other gets NOT_FOUND", async () => {
    const b = await clinic();
    const sara = await fullCustomer(b, "905550000001", "سارة");
    const results = await Promise.allSettled([1, 2].map(() => deleteContact(b.owner, sara.contactId, "سارة", { storage: store.storage })));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.auditLog.count({ where: { action: "contact.deleted" } })).toBe(1);
  });
});

describe("deleteContact while something else is running", () => {
  test("a download that ends after the deletion leaves no file", async () => {
    const b = await clinic();
    const m = await receive(b, "905550000001", "سارة", "IMAGE");
    const row = await prisma.messageMedia.findFirstOrThrow({ where: { messageId: m.messageId } });
    const late: MediaStorage = {
      ...store.storage,
      async put(key, bytes) {
        await deleteContact(b.owner, m.contactId, "سارة", { storage: store.storage });
        await store.storage.put(key, bytes);
      },
    };
    await prepareOne(b.workspaceId, row.id, { downloader: fakeDownloader(), stt: null, storage: late });
    expect(await prisma.contact.count({ where: { workspaceId: b.workspaceId } })).toBe(0);
    expect(await files()).toEqual([]);
  });

  test("an agent turn whose model answers after the deletion writes nothing and logs no error", async () => {
    const b = await clinic();
    const errors = vi.spyOn(logger, "error");
    const m = await receive(b, "905550000001", "سارة");
    const model = fakeModel(async () => {
      await deleteContact(b.owner, m.contactId, "سارة", { storage: store.storage });
      return answer("أهلاً بك");
    });
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model });
    expect(model.calls).toHaveLength(1);
    expect(Object.values(await rows(b.workspaceId)).every((n) => n === 0)).toBe(true);
    expect(errors).not.toHaveBeenCalled();
  });

  test("turns and deletions started together never leave a customer half deleted", async () => {
    const b = await clinic();
    for (let i = 0; i < 10; i++) {
      const m = await receive(b, `90555000010${i}`, "سارة");
      const turn = runAgentTurn(
        { workspaceId: b.workspaceId, triggerMessageId: m.messageId },
        { model: fakeModel(() => unknown("سأتأكد من الفريق", "سؤال")) },
      );
      await new Promise((resolve) => setTimeout(resolve, i * 8));
      await Promise.all([turn, deleteContact(b.owner, m.contactId, "سارة", { storage: store.storage })]);
    }
    expect(Object.values(await rows(b.workspaceId)).every((n) => n === 0)).toBe(true);
  });

  test("waits out a writer that locks a message first, then the conversation (the outbox's order)", async () => {
    const b = await clinic();
    const m = await receive(b, "905550000001", "سارة");
    let started!: () => void;
    const holding = new Promise<void>((resolve) => (started = resolve));
    const writer = prisma
      .$transaction(async (tx) => {
        await tx.message.update({ where: { id: m.messageId }, data: { failureCode: "x" } });
        started();
        await new Promise((resolve) => setTimeout(resolve, 300));
        await tx.conversation.updateMany({ where: { id: m.conversationId }, data: { updatedAt: new Date() } });
      })
      .catch(() => undefined); // either side may be the one the database cancels
    await holding;
    await deleteContact(b.owner, m.contactId, "سارة", { storage: store.storage });
    await writer;
    expect(await prisma.contact.count({ where: { workspaceId: b.workspaceId } })).toBe(0);
  });
});

describe("contactDeletionSummary", () => {
  test("counts messages and files, and shows a waiting message and the next appointment", async () => {
    const b = await clinic();
    const sara = await fullCustomer(b, "905550000001", "سارة");
    const messages = await prisma.message.count({ where: { conversationId: sara.conversationId } });
    const base = { messages, images: 1, voiceNotes: 1 };
    expect(await contactDeletionSummary(b.owner, sara.contactId)).toEqual({ ...base, upcomingAppointment: null, pendingAppointment: true, awaitingReply: false });

    const at = new Date(Date.now() + 3 * 24 * 3600_000);
    await confirmAppointment(b.owner, sara.requestId, at);
    await receive(b, "905550000001", "سارة", "TEXT", "شكراً، وسؤال أخير");
    expect(await contactDeletionSummary(b.owner, sara.contactId)).toEqual({
      ...base, messages: messages + 1, upcomingAppointment: at, pendingAppointment: false, awaitingReply: true,
    });

    await expectAppError(contactDeletionSummary(b.staff, sara.contactId), "FORBIDDEN");
    await expectAppError(contactDeletionSummary((await clinic("b")).owner, sara.contactId), "NOT_FOUND");
  });
});
