import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

type RouteContext = { params: Promise<{ companySlug: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { companySlug } = await context.params;
  const visitorSessionId = new URL(request.url).searchParams.get("visitorSessionId")?.trim();

  if (!visitorSessionId) return NextResponse.json({ error: "visitorSessionId required" }, { status: 400 });

  const company = await prisma.company.findUnique({ where: { slug: companySlug } });
  if (!company) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const conv = await prisma.conversation.findFirst({
    where: {
      companyId: company.id,
      visitorSessionId,
      status: { in: ["ESCALATED", "WAITING_CUSTOMER"] },
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true },
  });

  return NextResponse.json({ conversationId: conv?.id ?? null });
}