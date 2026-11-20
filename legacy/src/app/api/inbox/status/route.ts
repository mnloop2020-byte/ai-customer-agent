import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { z } from "zod";

const conversationActionSchema = z.object({
  conversationId: z.string(),
  action: z.enum(["close", "escalate", "reopen", "reopen_ai"]),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const payload = await readJsonBody(request);
  if (!payload) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const parsed = conversationActionSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Invalid action" }, { status: 400 });

  const conversation = await prisma.conversation.findFirst({
    where: { id: parsed.data.conversationId, companyId: user.companyId },
    include: { lead: true, messages: { orderBy: { createdAt: "desc" }, take: 6 } },
  });

  if (!conversation) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

  if (parsed.data.action === "escalate") {
    await prisma.$transaction([
      prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: "ESCALATED", closedAt: null },
      }),
      prisma.message.create({
        data: {
          conversationId: conversation.id,
          sender: "SYSTEM",
          body: "تم تحويل المحادثة إلى مندوب، انتظر قليلاً.",
        },
      }),
      prisma.handoff.create({
        data: {
          leadId: conversation.leadId,
          userId: user.id,
          reason: "Manual escalation from inbox",
          summary: conversation.messages
            .slice().reverse()
            .map((m) => `${m.sender}: ${m.body}`)
            .join("\n").slice(0, 2000),
        },
      }),
      prisma.auditLog.create({
        data: {
          companyId: user.companyId,
          actorId: user.id,
          action: "inbox.escalate",
          entity: "Conversation",
          entityId: conversation.id,
        },
      }),
    ]);
    return NextResponse.json({ status: "ESCALATED" });
  }

  if (parsed.data.action === "reopen_ai") {
    await prisma.$transaction([
      prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: "OPEN", closedAt: null },
      }),
      prisma.message.create({
        data: {
          conversationId: conversation.id,
          sender: "SYSTEM",
          body: "تم إعادة المحادثة للمساعد الذكي.",
        },
      }),
      prisma.auditLog.create({
        data: {
          companyId: user.companyId,
          actorId: user.id,
          action: "inbox.reopen_ai",
          entity: "Conversation",
          entityId: conversation.id,
        },
      }),
    ]);
    return NextResponse.json({ status: "OPEN" });
  }

  const nextStatus = parsed.data.action === "close" ? "CLOSED" : "OPEN";
  const closedAt = parsed.data.action === "close" ? new Date() : null;

  await prisma.$transaction([
    prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: nextStatus, closedAt },
    }),
    prisma.auditLog.create({
      data: {
        companyId: user.companyId,
        actorId: user.id,
        action: `inbox.${parsed.data.action}`,
        entity: "Conversation",
        entityId: conversation.id,
      },
    }),
  ]);

  return NextResponse.json({ status: nextStatus });
}