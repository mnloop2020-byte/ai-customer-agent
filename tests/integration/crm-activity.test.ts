import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listActivity, recordActivity } from "@/modules/crm/activity";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function ownerOf(email: string, name: string) {
  const { headers } = await signUpVerified(email, undefined, name);
  await createWorkspace(headers, { name: `${name} workspace` });
  const ctx = await requireWorkspaceContext(headers);
  return { headers, ctx };
}

async function contactIn(ctx: WorkspaceContext) {
  return scopedDb(ctx).contact.create({ data: { workspaceId: ctx.workspaceId, displayName: "سارة العتيبي", primaryPhone: "+966551234567" } });
}

describe("activity log", () => {
  test("entries come newest first with the actor's name, and the contact's last activity moves", async () => {
    const { headers, ctx } = await ownerOf("owner@clinic.com", "سارة المالكة");
    const contact = await contactIn(ctx);
    const db = scopedDb(ctx);

    await db.$transaction((tx) =>
      recordActivity(tx, { contactId: contact.id, type: "CONTACT_CREATED", actor: { type: "USER", id: ctx.userId } }),
    );
    await db.$transaction((tx) =>
      recordActivity(tx, {
        contactId: contact.id,
        type: "LEAD_STATUS_CHANGED",
        actor: { type: "AI" },
        data: { from: "NEW", to: "QUALIFIED" },
      }),
    );

    const entries = await listActivity(headers, contact.id);
    expect(entries.map((e) => [e.type, e.actorType, e.actorName])).toEqual([
      ["LEAD_STATUS_CHANGED", "AI", null],
      ["CONTACT_CREATED", "USER", "سارة المالكة"],
    ]);
    expect(entries[0].data).toEqual({ from: "NEW", to: "QUALIFIED" });
    expectNoPii(entries, ["سارة العتيبي"]);

    const after = await db.contact.findUniqueOrThrow({ where: { id: contact.id } });
    expect(after.lastActivityAt.getTime()).toBeGreaterThan(contact.lastActivityAt.getTime());
  });

  test("take limits the number of entries", async () => {
    const { headers, ctx } = await ownerOf("owner@clinic.com", "Owner");
    const contact = await contactIn(ctx);
    for (const type of ["CONTACT_CREATED", "NOTE_ADDED", "NOTE_ADDED"] as const) {
      await scopedDb(ctx).$transaction((tx) => recordActivity(tx, { contactId: contact.id, type, actor: { type: "SYSTEM" } }));
    }
    expect(await listActivity(headers, contact.id, { take: 2 })).toHaveLength(2);
  });

  test("another workspace's contact → NOT_FOUND, for reading and for writing", async () => {
    const a = await ownerOf("a@x.com", "A");
    const b = await ownerOf("b@x.com", "B");
    const contactInB = await contactIn(b.ctx);

    await expect(listActivity(a.headers, contactInB.id)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
    await expect(
      scopedDb(a.ctx).$transaction((tx) =>
        recordActivity(tx, { contactId: contactInB.id, type: "NOTE_ADDED", actor: { type: "SYSTEM" } }),
      ),
    ).rejects.toThrow();
    expect(await listActivity(b.headers, contactInB.id)).toEqual([]);
  });

  test("data accepts only flat values (type-level)", async () => {
    const { ctx } = await ownerOf("owner@clinic.com", "Owner");
    const contact = await contactIn(ctx);
    await scopedDb(ctx).$transaction((tx) =>
      recordActivity(tx, {
        contactId: contact.id,
        type: "DETAILS_UPDATED",
        actor: { type: "SYSTEM" },
        // @ts-expect-error nested objects are not allowed in activity data
        data: { fields: { budget: 1 } },
      }).catch(() => undefined),
    );
  });

  test("expectNoPii catches emails and phone numbers", () => {
    expect(() => expectNoPii([{ data: { to: "sara@clinic.com" } }])).toThrow();
    expect(() => expectNoPii([{ data: { phone: "966551234567" } }])).toThrow();
    expect(() => expectNoPii([{ data: { from: "NEW", to: "QUALIFIED", count: 3 } }])).not.toThrow();
    // ids may contain long digit runs inside letters; they are not phone numbers
    expect(() => expectNoPii([{ data: { appointmentId: "cmwpdc6070012tgtexw2sbw04" } }])).not.toThrow();
    expect(() => expectNoPii([{ data: { note: "call +966 55 123 4567" } }])).toThrow();
  });
});
