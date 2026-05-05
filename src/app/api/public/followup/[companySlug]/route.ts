import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { readJsonBody } from "@/lib/http/read-json";
import { getCompanyProfileBySlug } from "@/lib/company-profile-db";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companySlug: string }> }
) {
  const { companySlug } = await params;

  try {
const profile = await getCompanyProfileBySlug(companySlug);
const company = await prisma.company.findUnique({ where: { slug: companySlug } });
if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });    const payload = await readJsonBody(request);
    if (!payload) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

    const { visitorSessionId, message } = payload as {
      visitorSessionId?: string;
      message?: string;
    };

    if (!visitorSessionId || !message) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 });
    }

    // البحث عن المحادثة الحالية
    const conversation = await prisma.conversation.findFirst({
where: { companyId: company.id, visitorSessionId },      orderBy: { updatedAt: "desc" },
    });

    if (!conversation) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    // حفظ رسالة المتابعة
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: "AI",
        body: message,
        metadata: { type: "followup" },
      },
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Company not found" }, { status: 404 });
  }
}