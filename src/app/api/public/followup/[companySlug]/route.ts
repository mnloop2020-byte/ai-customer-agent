/**
 * src/app/api/leads/[leadId]/re-engage/route.ts
 * 
 * POST — يُعيد تفعيل عميل Lost ويجدول رسالة متابعة
 * يُستدعى من زر "إعادة استهداف" في صفحة Leads
 */

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma }         from "@/lib/db";
import { readJsonBody }   from "@/lib/http/read-json";
import { z }              from "zod";

type RouteContext = {
  params: Promise<{ leadId: string }>;
};

const reEngageSchema = z.object({
  // عدد الأيام للمتابعة (افتراضي: 3 أيام)
  daysFromNow: z.number().min(0).max(30).default(3),
  // نوع رسالة إعادة الاستهداف
  messageType: z.enum(["discount_offer", "new_service", "check_in"]).default("check_in"),
  // ملاحظة مخصصة (اختياري)
  note: z.string().max(500).optional(),
});

// قوالب رسائل إعادة الاستهداف
const RE_ENGAGE_MESSAGES = {
  discount_offer: (name: string) =>
    `مرحباً ${name !== "زائر Web Chat" ? name : ""}! 👋 لدينا عرض خاص هذا الأسبوع قد يهمك — هل لديك دقيقة للحديث؟`,
  new_service: (name: string) =>
    `مرحباً ${name !== "زائر Web Chat" ? name : ""}! أطلقنا مؤخراً خدمة جديدة قد تكون مناسبة لاحتياجاتك. هل تريد معرفة التفاصيل؟`,
  check_in: (name: string) =>
    `مرحباً ${name !== "زائر Web Chat" ? name : ""}! 😊 أردت فقط التحقق — هل تغيّر وضعكم منذ آخر تحدث؟ يسعدني مساعدتك إذا كنت لا تزال مهتماً.`,
};

export async function POST(request: Request, { params }: { params: { companySlug: string } }) {
  const { companySlug } = params;
    const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { leadId } = await context.params;

  const payload = await readJsonBody(request);
  if (!payload)  return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const parsed = reEngageSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: "Invalid data" }, { status: 400 });

  const { daysFromNow, messageType, note } = parsed.data;

  // تحقق أن الـ lead ينتمي لشركة هذا المستخدم
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, companyId: user.companyId },
    include: {
      conversations: {
        orderBy: { updatedAt: "desc" },
        take: 1,
      },
    },
  });

  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

  // بناء رسالة إعادة الاستهداف
  const reEngageMessage = RE_ENGAGE_MESSAGES[messageType](lead.fullName ?? "زائر Web Chat");
  const finalMessage = note ? `${reEngageMessage}\n\nملاحظة: ${note}` : reEngageMessage;

  // حساب تاريخ المتابعة
  const dueAt = new Date();
  dueAt.setDate(dueAt.getDate() + daysFromNow);

  // إذا كان هناك محادثة موجودة، احفظ الرسالة فيها
  // وإلا أنشئ محادثة جديدة للمتابعة
  let conversationId = lead.conversations[0]?.id;

  if (!conversationId) {
    const newConv = await prisma.conversation.create({
      data: {
        companyId: user.companyId,
        leadId:    lead.id,
        channel:   "WEB_CHAT",
        status:    "OPEN",
      },
    });
    conversationId = newConv.id;
  }

  // حفظ رسالة المتابعة المجدولة
  await prisma.message.create({
    data: {
      conversationId,
      sender:   "AI",
      body:     finalMessage,
      metadata: {
        type:        "re_engage",
        messageType,
        scheduledAt: dueAt.toISOString(),
        daysFromNow,
        note:        note ?? null,
        triggeredBy: user.id,
      },
    },
  });

  // إعادة تفعيل الـ lead: من Lost → Cold مع تجديد النشاط
  await prisma.lead.update({
    where: { id: lead.id },
    data: {
      status:     "COLD",
      score:      25, // نقطة بداية معقولة
      lostReason: null,
      agentMemory: {
        reEngaged:      true,
        reEngagedAt:    new Date().toISOString(),
        reEngageType:   messageType,
        scheduledDueAt: dueAt.toISOString(),
      },
    },
  });

  return NextResponse.json({
    success:  true,
    message:  finalMessage,
    dueAt:    dueAt.toISOString(),
    leadId:   lead.id,
    newStatus: "COLD",
  });
}