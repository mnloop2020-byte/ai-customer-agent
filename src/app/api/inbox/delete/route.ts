import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { z } from "zod";

const deleteSchema = z.object({
  conversationId: z.string(),
  type: z.enum(["hide", "permanent"]),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const payload = await readJsonBody(request);
  if (!payload) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const parsed = deleteSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const conversation = await prisma.conversation.findFirst({
    where: { id: parsed.data.conversationId, companyId: user.companyId },
  });

  if (!conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (parsed.data.type === "hide") {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    return NextResponse.json({ success: true });
  }

  // حذف نهائي
  await prisma.message.deleteMany({ where: { conversationId: conversation.id } });
  await prisma.aiRun.deleteMany({ where: { conversationId: conversation.id } });
  await prisma.conversation.delete({ where: { id: conversation.id } });

  return NextResponse.json({ success: true });
}