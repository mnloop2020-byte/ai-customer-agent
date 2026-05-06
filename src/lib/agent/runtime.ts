/**
 * runtime.ts — Sales Engine Runtime
 *
 * الترتيب:
 * 1. تحليل الرسالة (intent + objection + context)
 * 2. Scoring (calculateScore)
 * 3. Routing (resolveRoute)
 * 4. تحديد stage + CTA
 * 5. بناء system prompt بالنتائج
 * 6. LLM يصيغ الرد فقط
 */

import type { ChatMessageInput } from "@/domain/chat";
import type { CompanyProfile }    from "@/domain/company";
import { prisma }                 from "@/lib/db";
import { searchKnowledge }        from "@/lib/knowledge";
import { getConversationHistory, saveMessage } from "@/lib/agent/memory";
import { calculateScore }                      from "@/lib/agent/scoring";
import { resolveRoute, buildCtaButtons, stageLabel } from "@/lib/agent/routing";
import type { ConversationPhase } from "@/domain/agent/conversation-state";

const AGENT_CONTEXT_LIMIT = 12;

type RunAgentTurnInput = {
  companyId:      string;
  companyProfile: CompanyProfile;
  message:        ChatMessageInput;
};

type HistoryMsg = { sender: string; body: string };

/* ─── Intent detection ─── */
function detectIntent(message: string): string {
  const normalized = normalizeArabic(message);
  const compact = normalized.replace(/\s+/g, "");

  if (/مااسمك|منانت|منانتم|ماهوالنظام/.test(compact)) return "identity_question";
  if (/ماهيخدمات|ماخدمات|وشخدمات|ايشخدمات|خدماتكم|خدماتك|ماذاتقدم|ماتقدمون/.test(compact)) return "service_inquiry";
  if (/كمالسعر|كمسعر|كمتكلف|ماالسعر|مالسعر|الاسعار|الباقات|السعر/.test(compact)) return "ask_price";
  if (/اريدالبدء|اريدالاشتراك|اريدالطلب|اريدالشراء|ابداالان|كيفابدا|كيفاشترك|اشترك/.test(compact)) return "booking";
  if (/كيفيعمل|كيفتعمل|اشرح|وضح|ماالفرق/.test(compact)) return "capabilities_question";
  if (/مرحبا|اهلا|هلا|السلام|hello|hi/.test(normalized)) return "greeting";

  if (/أريد\s+(البدء|الاشتراك|الطلب|الشراء)|كيف\s+(أبدأ|أشترك|أسجل)/u.test(message)) return "booking";
  if (/كم\s+(السعر|التكلفة|الثمن|يكلف|تكلف)|الأسعار|الباقات/u.test(message))           return "ask_price";
  if (/عرض\s+سعر|أحتاج\s+عرض|عرض\s+مخصص/u.test(message))                              return "ask_quote";
  if (/ما\s+(هي\s+)?(خدمات|خدمة|تقدمون|تقدم)|ما\s+الذي\s+تقدم/u.test(message))        return "service_inquiry";
  if (/مرحبا|أهلا|السلام|هلا|hello|hi\b/iu.test(message))                               return "greeting";
  if (/من\s+أنت|ما\s+اسمك|ما\s+هو\s+النظام/u.test(message))                            return "identity_question";
  if (/ساعات\s+(العمل|الدوام)|متى\s+تفتح/u.test(message))                              return "hours_question";
  if (/أين|موقع|عنوان|وين/u.test(message))                                              return "location_question";
  if (/(غالي|غلي|مكلف|expensive|too\s+much)/iu.test(message))                           return "objection_price";
  if (/(مو\s+محتاج|مش\s+محتاج|لست\s+مهتم|not\s+interested)/iu.test(message))           return "not_interested";
  if (/(مهتم|مهتمة|يهمني|يهمنا|interested)/iu.test(message))                           return "purchase_intent";
  if (/(ما\s+الفرق|كيف\s+يعمل|وضّح|اشرح)/u.test(message))                              return "capabilities_question";
  return "general";
}

/* ─── Objection detection ─── */
function detectObjection(message: string): { hasObjection: boolean; type: string } {
  if (/(غالي|غلي|مكلف|السعر\s+عالي|expensive)/iu.test(message))          return { hasObjection: true, type: "PRICE" };
  if (/(عندي\s+بديل|عندي\s+خيار|شركة\s+ثانية|أرخص)/u.test(message))      return { hasObjection: true, type: "COMPETITOR" };
  if (/(سأفكر|راح\s+أفكر|بعدين|لاحقًا|مش\s+الوقت)/u.test(message))      return { hasObjection: true, type: "TIMING" };
  if (/(مو\s+واثق|مش\s+واثق|احتاج\s+دليل|تثبت)/u.test(message))          return { hasObjection: true, type: "TRUST" };
  if (/(ما\s+عندي\s+صلاحية|محتاج\s+أستشير|مدير)/u.test(message))         return { hasObjection: true, type: "AUTHORITY" };
  return { hasObjection: false, type: "NONE" };
}

function normalizeArabic(text: string) {
  return text
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function summarizeServices(profile: CompanyProfile) {
  return profile.services
    .slice(0, 3)
    .map((service) => service.name.trim())
    .filter(Boolean)
    .join("، ");
}

function uniqueServicePrices(profile: CompanyProfile) {
  return [...new Set(profile.services.map((service) => service.price.trim()).filter(Boolean))];
}

function findRelevantService(profile: CompanyProfile, message: string) {
  const normalizedMessage = normalizeArabic(message);
  return (
    profile.services.find((service) => normalizedMessage.includes(normalizeArabic(service.name))) ??
    profile.services[0] ??
    null
  );
}

function findFaqAnswer(profile: CompanyProfile, message: string) {
  const normalizedMessage = normalizeArabic(message);
  return (
    profile.faqs.find((faq) => {
      const normalizedQuestion = normalizeArabic(faq.question);
      return normalizedQuestion && normalizedMessage.includes(normalizedQuestion);
    }) ?? null
  );
}

function isAmbiguousShortMessage(message: string) {
  const normalized = normalizeArabic(message);
  if (!normalized) return false;
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length > 3) return false;
  if (normalized.length > 24) return false;
  if (/^(مرحبا|اهلا|هلا|السلام|نعم|لا|تمام|اوكي|ok|hello|hi)$/iu.test(normalized)) return false;
  if (/\d/.test(normalized)) return false;
  return true;
}

function buildDeterministicReply(input: {
  intent: string;
  profile: CompanyProfile;
  message: string;
  objectionType: string;
}): string | null {
  const { intent, profile, message, objectionType } = input;
  const relevantService = findRelevantService(profile, message);
  const faq = findFaqAnswer(profile, message);
  const servicesSummary = summarizeServices(profile);
  const prices = uniqueServicePrices(profile);

  if (faq) {
    return `${faq.answer} وإذا رغبت أشرح لك الخدمة الأنسب لوضعك الحالي بشكل مختصر.`;
  }

  if (intent === "general" && isAmbiguousShortMessage(message)) {
    return `يبدو أن رسالتك غير واضحة بالنسبة لي. هل تقصد السؤال عن الخدمات، الأسعار، أو طريقة البدء؟`;
  }

  switch (intent) {
    case "greeting":
      return `أهلًا، نساعد الشركات على زيادة العملاء وتقليل ضغط الرد عبر واتساب والموقع. هل تركيزكم الآن على زيادة العملاء أم أتمتة الردود؟`;

    case "identity_question":
      return `${profile.name} تقدم حلولًا ذكية لأتمتة الردود وتنظيم العملاء وزيادة التحويل. هل تريد نظرة سريعة على الخدمات أم الأسعار؟`;

    case "hours_question":
      return profile.workingHours
        ? `ساعات العمل لدينا ${profile.workingHours}. وإذا رغبت أشرح لك الخدمة الأنسب لاحتياجك الحالي بشكل سريع.`
        : `نرد على استفسارات الموقع بشكل مستمر، وأقدر أوضح لك الخدمة الأنسب لاحتياجك الحالي الآن.`;

    case "location_question":
      return profile.location
        ? `موقعنا ${profile.location}. وإذا رغبت أشرح لك كيف نخدمكم أونلاين ونبدأ معكم بسرعة.`
        : `نخدم العملاء أونلاين ونقدر نبدأ معكم بدون تعقيد. هل تريد معرفة الخدمة الأنسب لكم أم الأسعار؟`;

    case "service_inquiry":
      if (servicesSummary) {
        return `خدماتنا الأساسية تشمل ${servicesSummary}. إذا تحب أوجّهك مباشرة، هل احتياجكم الآن زيادة العملاء أم تنظيم الردود والمتابعة؟`;
      }
      return `${profile.name} تقدم حلولًا لأتمتة الردود وتنظيم العملاء وتحسين التحويل. هل تريد شرحًا سريعًا للخدمة الأنسب لكم؟`;

    case "capabilities_question":
      return `نربط الردود الفورية مع تأهيل العملاء والمتابعة حتى لا تضيع الفرص ويتخفف الضغط على الفريق. هل تريد أن أشرحها من زاوية واتساب أم من زاوية الموقع؟`;

    case "ask_price":
    case "ask_quote":
      if (relevantService?.price) {
        return `${relevantService.name} متاحة بسعر ${relevantService.price}. إذا تحب أوضح لك الفرق بين الأنسب لكم الآن، هل استخدامكم يتركز على واتساب أم الموقع؟`;
      }
      if (prices.length > 0) {
        return `لدينا باقات تبدأ من ${prices[0]}${prices[1] ? ` وتصل إلى ${prices[1]}` : ""}. إذا تحب أرشح لك الأنسب، هل هدفكم الآن زيادة العملاء أم تقليل ضغط الرد؟`;
      }
      return `لدينا أكثر من باقة بحسب حجم الاستخدام والاحتياج. إذا تحب أرشح لك الأنسب، هل تركيزكم الآن على واتساب أم الموقع؟`;

    case "booking":
    case "purchase_intent":
      if (relevantService?.price) {
        return `ممتاز، الأنسب كبداية غالبًا ${relevantService.name} بسعر ${relevantService.price}. إذا يناسبك نبدأ بخطوة واحدة: أرسل اسمك ورقم واتسابك لنرتب التفعيل.`;
      }
      return `ممتاز، نقدر نبدأ معكم بخطوة واضحة وسريعة حسب احتياجكم الحالي. إذا يناسبك أرسل اسمك ورقم واتسابك لنرتب البداية.`;

    case "objection_price":
      return `إذا كان ضغط الردود يضيّع عملاء يوميًا فالتكلفة غالبًا أقل من خسارة الفرص نفسها. هل الاعتراض عندكم على السعر تحديدًا أم على وضوح العائد؟`;

    case "not_interested":
      return `مفهوم، الفكرة تناسب أكثر الفرق التي عندها ضغط ردود أو فرص تضيع بسبب التأخير. إذا تغيّر الاحتياج لاحقًا أشرح لك الأنسب في دقيقة.`;

    default:
      if (objectionType === "PRICE") {
        return `العائد الحقيقي هنا ليس في الأداة نفسها بل في تقليل الفرص الضائعة وتسريع الرد على العملاء. هل الاعتراض عندكم على السعر نفسه أم على وضوح النتيجة؟`;
      }
      return null;
  }
}

function isWeakModelReply(reply: string) {
  const normalized = reply.toLowerCase();
  return (
    /according to|the user|looking at the history|strict rules|i need to|i should|final customer|system prompt|they said|underlying goal/.test(normalized) ||
    /thank you for contacting|do you want to know more about our services/.test(normalized) ||
    /شكرًا لتواصلك.*هل تريد معرفة المزيد عن خدماتنا/u.test(reply) ||
    /[a-z]{4,}/i.test(reply) && /according|history|rules|customer|reply|services/.test(normalized) ||
    reply.trim().length > 520
  );
}

function finalizeAgentReply(input: {
  rawReply: string;
  intent: string;
  profile: CompanyProfile;
  message: string;
  objectionType: string;
}) {
  const directReply = buildDeterministicReply({
    intent: input.intent,
    profile: input.profile,
    message: input.message,
    objectionType: input.objectionType,
  });

  if (!input.rawReply.trim()) {
    return directReply ?? buildFallbackReply(input.profile, input.message);
  }

  if (isWeakModelReply(input.rawReply)) {
    return directReply ?? buildFallbackReply(input.profile, input.message);
  }

  return input.rawReply.trim();
}

/* ─── Extract context from history ─── */
function extractContextFromHistory(history: HistoryMsg[]) {
  const joined = history.filter(m => m.sender === "CUSTOMER").map(m => m.body).join(" ");
  const msgMatch  = joined.match(/(\d{1,5})\s*(?:رساله|رسالة|محادثه|محادثة)/u);
  const teamMatch = joined.match(/(\d{1,3})\s*(?:أشخاص|اشخاص|موظف|شخص)\s*(?:يرد|يردون)/u);
  return {
    messagesPerDay: msgMatch  ? Number(msgMatch[1])  : undefined,
    teamSize:       teamMatch ? Number(teamMatch[1]) : undefined,
  };
}

/* ─── Missing fields ─── */
function detectMissingFields(history: HistoryMsg[], context: { messagesPerDay?: number; teamSize?: number }): string[] {
  const customerMsgs = history.filter(m => m.sender === "CUSTOMER").length;
  if (customerMsgs < 1 || customerMsgs > 4) return [];
  const fields: string[] = [];
  if (!context.messagesPerDay) fields.push("messages_per_day");
  if (!context.teamSize)       fields.push("team_size");
  return fields;
}

/* ═══════════════════════════════════════════════════════ */
export async function runAgentTurn({ companyId, companyProfile, message }: RunAgentTurnInput) {

  // 1. Get / create conversation
 async function getOrCreateConversation(input: {
  companyId: string;
  conversationId?: string;
  visitorSessionId?: string;
  customerName?: string;
  customerEmail?: string;
}) {
  // ── 1. محاولة استرجاع محادثة موجودة بالـ conversationId ──
  if (input.conversationId) {
    const conv = await prisma.conversation.findFirst({
      where: { id: input.conversationId, companyId: input.companyId },
      include: { lead: { include: { service: true } } },
    });
    if (conv) {
      if (conv.status === "ESCALATED" || conv.status === "WAITING_CUSTOMER") {
        return { conversation: conv, lead: conv.lead, escalated: true };
      }
      return { conversation: conv, lead: conv.lead };
    }
  }
 
  // ── 2. ذاكرة بين الجلسات: ابحث عن lead سابق بنفس visitorSessionId ──
  let rememberedName: string | null = null;
  let previousLead = null;
 
  if (input.visitorSessionId) {
    // ابحث عن أي محادثة سابقة لنفس الزائر في هذه الشركة
    const previousConv = await prisma.conversation.findFirst({
      where: {
        companyId: input.companyId,
        visitorSessionId: input.visitorSessionId,
      },
      include: {
        lead: { include: { service: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
 
    if (previousConv) {
      previousLead = previousConv.lead;
      // استرجع الاسم المحفوظ إن وُجد ولم يكن "زائر Web Chat"
      if (
        previousConv.lead.fullName &&
        previousConv.lead.fullName !== "زائر Web Chat" &&
        previousConv.lead.fullName !== "زائر محادثة الموقع"
      ) {
        rememberedName = previousConv.lead.fullName;
      }
    }
  }
 
  // ── 3. حدد الاسم النهائي: الأولوية للاسم الجديد، ثم المحفوظ ──
  const finalName =
    (input.customerName && input.customerName.trim()) ||
    rememberedName ||
    "زائر Web Chat";
 
  // ── 4. إنشاء lead جديد ──
  const lead = await prisma.lead.create({
    include: { service: true },
    data: {
      companyId:   input.companyId,
      fullName:    finalName,
      email:       input.customerEmail ?? previousLead?.email ?? undefined,
      channel:     "WEB_CHAT",
      status:      "NEW",
      score:       0,
      // انقل الـ agentMemory من الجلسة السابقة كنقطة بداية
      agentMemory: previousLead?.agentMemory ?? undefined,
    },
  });
 
  // ── 5. إنشاء محادثة جديدة ──
  const conversation = await prisma.conversation.create({
    data: {
      companyId:        input.companyId,
      leadId:           lead.id,
      visitorSessionId: input.visitorSessionId,
      channel:          "WEB_CHAT",
      status:           "OPEN",
    },
  });
 
  return { conversation, lead, isReturning: !!rememberedName, rememberedName };
}

const ctx = await getOrCreateConversation({
    companyId,
    conversationId: message.conversationId,
    visitorSessionId: message.visitorSessionId,
    customerName: message.customerName,
    customerEmail: message.customerEmail,
  });

  // إذا المحادثة عند مندوب — احفظ رسالة العميل فقط ولا ترد بالـ AI
  if ((ctx as { escalated?: boolean }).escalated) {
    await saveMessage({ conversationId: ctx.conversation.id, sender: "CUSTOMER", body: message.body });
    return {
      message: "رسالتك وصلت، المندوب سيرد عليك قريباً.",
      conversationId: ctx.conversation.id,
    };
  }

  // 2. Load history
  const history = await getConversationHistory(ctx.conversation.id, AGENT_CONTEXT_LIMIT);

  // 3. Save customer message
  await saveMessage({ conversationId: ctx.conversation.id, sender: "CUSTOMER", body: message.body });

  // 4. Knowledge search
  const knowledgeResults = await searchKnowledge({ companyId, query: message.body, take: 4 });

  // 5. Analyse message
  const intent             = detectIntent(message.body);
  const { hasObjection, type: objectionType } = detectObjection(message.body);
  const extractedCtx       = extractContextFromHistory(history);
  const missingFields      = detectMissingFields(history, extractedCtx);
  const handoffRequested   = /(تحدث\s+مع\s+مندوب|أريد\s+مندوب|speak\s+to\s+human)/iu.test(message.body);
  const previousScore      = (message as { leadSnapshot?: { score?: number } }).leadSnapshot?.score ?? ctx.lead.score ?? 0;

  // 6. Scoring
  const scoring = calculateScore({
    intent,
    stage:           (ctx.lead.buyingStage as ConversationPhase) ?? "DISCOVERY",
    currentMessage:  message.body,
    customerContext: {
      facts:           [],
      painPoints:      [],
      previousAnswers: history.filter(m => m.sender === "CUSTOMER").map(m => m.body).slice(-4),
      messagesPerDay:  extractedCtx.messagesPerDay,
      teamSize:        extractedCtx.teamSize,
    },
    history,
    previousScore,
  });

  // 7. Routing
  const routing = resolveRoute({
    intent, scoring, currentMessage: message.body, history,
    missingFields, hasObjection, objectionType, handoffRequested,
  });

  // 8. CTA buttons
  const ctaButtons = buildCtaButtons(routing.ctaType, scoring.temperature);

  // 9. Build system prompt
  const systemPrompt = buildSystemPrompt({
    companyProfile, knowledgeResults, scoring, routing,
    intent, missingFields, hasObjection, objectionType, ctaButtons,
  });

const servicesText = companyProfile.services
  .map(
    (service) =>
      `- ${service.name}: ${service.price}\n  الوصف: ${service.description}`,
  )
  .join("\n");

const knowledgeChunks = await prisma.knowledgeChunk.findMany({
  where: {
    companyId,
  },
  take: 8,
  orderBy: {
    createdAt: "desc",
  },
});

const knowledgeText = knowledgeChunks
  .map((chunk: { content: string }) => `- ${chunk.content.trim()}`)
  .join("\n");

const fullSystemPrompt = `
${systemPrompt}

===== معلومات الشركة =====
اسم الشركة: ${companyProfile.name}
المجال: ${companyProfile.industry}
الوصف: ${companyProfile.description}
الموقع: ${companyProfile.location}
ساعات العمل: ${companyProfile.workingHours}

===== أسلوب الرد =====
${companyProfile.tone}

===== الأوامر الإلزامية =====
${companyProfile.executionRules}

===== قاعدة المعرفة =====
${knowledgeText || "لا توجد معرفة إضافية محفوظة."}
===== قواعد التصعيد لمندوب =====
${companyProfile.handoffRule}

===== الخدمات والأسعار =====
${servicesText}

التعليمات النهائية:
- يمنع نسخ أي نص من قاعدة المعرفة حرفيًا.
- يجب إعادة صياغة المعلومات بأسلوب مختلف في كل مرة.
- استخدم الأمثلة كمرجع فقط وليس كنص جاهز.
- يجب استخدام معلومات الشركة والخدمات والأسعار أعلاه فقط.
- يجب الاعتماد على قاعدة المعرفة أعلاه في الإجابة عند توفر معلومات مرتبطة بسؤال العميل.
- يجب الالتزام بالأوامر الإلزامية.
- لا تخترع أسعار أو خدمات غير موجودة.
- الرد باللغة العربية فقط.
- يجب عدم استخدام أي اسم شركة غير الاسم المذكور أعلاه.
`;
  // 10. Build a stronger first reply for common customer asks, then fall back to the model.
const messages = buildMessages(fullSystemPrompt, history, message.body, ctx.lead);
const deterministicReply = buildDeterministicReply({
  intent,
  profile: companyProfile,
  message: message.body,
  objectionType,
});
const rawReply = deterministicReply ?? await callLLM(messages, companyProfile);
const reply = deterministicReply
  ? deterministicReply
  : finalizeAgentReply({
      rawReply,
      intent,
      profile: companyProfile,
      message: message.body,
      objectionType,
    });
const replyProvider = deterministicReply ? "deterministic" : (process.env.AI_PROVIDER ?? "groq");

// 11. Save AI reply
await saveMessage({ conversationId: ctx.conversation.id, sender: "AI", body: reply });
  // 12. Update lead
  const newStatus = scoring.temperature === "Hot" ? "HOT"
    : scoring.temperature === "Warm" ? "WARM"
    : scoring.temperature === "Cold" ? "COLD" : "UNQUALIFIED";

  // map ConversationPhase → Prisma BuyingStage enum
  const phaseToStage: Record<string, string> = {
    OPENING:            "NEW",
    DISCOVERY:          "DISCOVERY",
    QUALIFICATION:      "QUALIFICATION",
    VALUE_BUILDING:     "QUALIFICATION",
    OBJECTION_HANDLING: "NEGOTIATION",
    OFFER:              "OFFER",
    CLOSING:            "NEGOTIATION",
    FOLLOW_UP:          "FOLLOW_UP",
    HANDOFF:            "NEGOTIATION",
    LOST:               "LOST",
  };
  const prismaBuyingStage = phaseToStage[routing.stage] ?? "DISCOVERY";

  await prisma.lead.update({
    where: { id: ctx.lead.id },
    data: {
      score:       scoring.score,
      status:      newStatus,
      intent,
      buyingStage: prismaBuyingStage as never,
      route:       routing.route,
      lastSummary: `Intent:${intent} | Stage:${routing.stage} | Score:${scoring.score} | Temp:${scoring.temperature}`,
      agentMemory: {
        lastIntent:      intent,
        lastScore:       scoring.score,
        lastTemperature: scoring.temperature,
        lastStage:       routing.stage,
        missingFields,
        messagesPerDay:  extractedCtx.messagesPerDay,
        teamSize:        extractedCtx.teamSize,
        hasObjection,
        objectionType,
      },
    },
  });

  // 13. Return
  return {
    message:                reply,
    leadScore:              scoring.score,
    intent,
    temperature:            scoring.temperature,
    nextAction:             routing.nextAction,
    route:                  routing.route,
    conversationId:         ctx.conversation.id,
    leadId:                 ctx.lead.id,
    qualificationStatus:    missingFields.length === 0 ? "QUALIFIED" : "DISCOVERING",
    buyingStage:            routing.stage,
    missingFields,
    summary:                `Score:${scoring.score} | ${stageLabel(routing.stage)}`,
    knowledgeSources:       [...new Set(knowledgeResults.map(r => r.documentTitle))],
    knowledgeSourceDetails: knowledgeResults.map(r => ({ documentTitle: r.documentTitle, content: r.content.slice(0, 360), score: r.score })),
    matchedKnowledge:       knowledgeResults.map(r => `${r.documentTitle}: ${r.content.slice(0, 140)}`),
    aiProvider:             replyProvider,
    toolCalls:              [],
    ctaButtons,
    scoringSignals:         scoring.signals,
  };
}

/* ════════════════════════════════════════════════════════════
   SYSTEM PROMPT — Execution Contract
   ════════════════════════════════════════════════════════════ */

/**
 * بناء قواعد الحظر المطلق بناءً على المرحلة الحالية.
 * هذه القواعد تُوضع في أعلى الـ prompt وهي غير قابلة للتجاوز.
 */
function buildHardProhibitions(
  stage: ConversationPhase,
  route: string,
  hasObjection: boolean,
): string {
  const base = [
    "❌ يُحظر تقديم أي عروض أو تجارب أو خصومات غير موجودة في مصادر المعرفة.",
    "❌ يُحظر ذكر روابط أو واتساب أو طرق تواصل غير موجودة في مصادر المعرفة.",
    "❌ يُحظر شرح خطوات التنفيذ أو التفاصيل التقنية في مرحلة الإغلاق.",
    "❌ يُحظر إعطاء أكثر من خطوة واحدة في مرحلة الإغلاق.",
    "❌ يُحظر تماماً: الرد العام أو المقدمات الفارغة مثل 'بالطبع' أو 'بالتأكيد' أو 'شكراً لتواصلك'.",
    "❌ يُحظر تماماً: البدء بسؤال. كل رد يبدأ بجملة فائدة أو إقناع ملموس.",
    "❌ يُحظر تماماً: اختراع معلومات غير موجودة في مصادر المعرفة.",
    "❌ يُحظر تماماً: أكثر من سؤال واحد في نفس الرد.",
  ];

  // حظر خاص بكل مرحلة
  const stageProhibitions: Partial<Record<ConversationPhase, string[]>> = {
    DISCOVERY: [
      "❌ يُحظر في هذه المرحلة: ذكر الأسعار أو الباقات قبل فهم وضع العميل.",
      "❌ يُحظر في هذه المرحلة: عرض الخيارات أو الحلول قبل كشف المشكلة.",
    ],
    QUALIFICATION: [
      "❌ يُحظر في هذه المرحلة: الانتقال للأسعار قبل الحصول على المعلومات المطلوبة.",
    ],
    VALUE_BUILDING: [
      "❌ يُحظر في هذه المرحلة: ذكر المنافسين أو المقارنات.",
      "❌ يُحظر في هذه المرحلة: طرح أسئلة تأهيل جديدة.",
    ],
    OBJECTION_HANDLING: [
      "❌ يُحظر في هذه المرحلة: تجاهل الاعتراض والانتقال لموضوع آخر.",
      "❌ يُحظر في هذه المرحلة: التراجع عن السعر أو تقديم خصم غير مصرح به.",
      "❌ يُحظر في هذه المرحلة: الاعتذار عن السعر.",
    ],
    OFFER: [
      "❌ يُحظر في هذه المرحلة: إخفاء السعر أو التحايل على ذكره.",
      "❌ يُحظر في هذه المرحلة: طرح أسئلة تأهيل بعد ذكر السعر.",
    ],
    CLOSING: [
      "❌ يُحظر في هذه المرحلة: طرح أسئلة جديدة تُعيق القرار.",
      "❌ يُحظر في هذه المرحلة: إعادة شرح الخدمة من البداية.",
      "❌ يُحظر في هذه المرحلة: إعطاء خيارات كثيرة تُشتت العميل.",
    ],
    HANDOFF: [
      "❌ يُحظر في هذه المرحلة: محاولة الإغلاق بدلاً من التحويل.",
    ],
  };

  const specific = stageProhibitions[stage] ?? [];

  // حظر إضافي عند وجود اعتراض في مراحل غير OBJECTION_HANDLING
  const objectionExtra = hasObjection && stage !== "OBJECTION_HANDLING"
    ? ["❌ يُحظر: تجاهل الاعتراض الذي ذكره العميل. يجب معالجته أولاً."]
    : [];

  return [...base, ...specific, ...objectionExtra].join("\n");
}

/**
 * بناء عقد التنفيذ الإلزامي لكل مرحلة.
 * هذا هو القالب الذي يجب أن يلتزم به الـ LLM حرفياً.
 */
function buildExecutionContract(
  stage: ConversationPhase,
  route: string,
  nextAction: string,
  temperature: string,
  hasObjection: boolean,
  objectionType: string,
  missingFields: string[],
): string {
  const header = `[عقد التنفيذ — المرحلة: ${stageLabel(stage)} | المسار: ${route}]`;

  // ── HANDOFF ──
  if (route === "HUMAN_HANDOFF" || stage === "HANDOFF") {
    return `${header}
الإجراء الإلزامي:
1. أخبر العميل أنك ستوصله بمندوب متخصص الآن.
2. إذا لم يكن هناك رقم تواصل → اطلبه بجملة واحدة.
3. لا تحاول الإغلاق بنفسك.
القالب: [جملة تطمين] + [طلب معلومة تواصل إن لزم]`;
  }

  // ── CLOSING / BOOKING ──
  if (stage === "CLOSING" || route === "BOOKING" || nextAction === "CONFIRM_READINESS") {
    return `${header}
    
⚠️ هذا عقد تنفيذي ملزم:
- يجب الالتزام بهذه الخطوات حرفياً
- لا يُسمح بتغيير الترتيب
- لا يُسمح بإضافة شرح إضافي
- إذا لم يتم الالتزام يعتبر الرد غير صالح

في حالة READY / CLOSING:

الإجراء الإلزامي:
1. ابدأ بجملة تأكيد قصيرة (مثل: ممتاز 👍 أو تمام)
2. رشّح باقة واحدة فقط حسب حالة العميل
3. أعطِ خطوة واحدة فقط للبدء (بدون شرح)
4. اختم بسؤال إغلاق مباشر (مثل: نبدأ الآن؟)

❌ ممنوع:
- شرح خطوات التنفيذ
- ذكر تفاصيل تقنية
- إعطاء أكثر من خطوة
- اختراع رابط أو واتساب
- طرح أي سؤال غير سؤال الإغلاق

صيغة الرد المطلوبة:
[تأكيد] + [باقة مناسبة] + [خطوة واحدة] + [سؤال إغلاق]
`;
  }
  // ── OBJECTION_HANDLING ──
  if (hasObjection) {
    if (objectionType === "PRICE") {
      return `${header}
الإجراء الإلزامي — اعتراض السعر:
1. أعد تأطير القيمة بنتيجة ملموسة (وفّر وقت / زيادة مبيعات / تقليل تكلفة).
2. لا تتراجع عن السعر ولا تعتذر عنه.
3. اكشف السبب الحقيقي بسؤال واحد: "هل الموضوع السعر تحديداً أم هناك شيء آخر؟"
القالب: [قيمة ملموسة بأرقام] + [إعادة تأطير] + [سؤال كشف السبب]`;
    }
    if (objectionType === "TIMING") {
      return `${header}
الإجراء الإلزامي — اعتراض التوقيت:
1. اعترف بالتوقيت دون إلحاح.
2. أوجد urgency ملموسة (فرصة محدودة / تكلفة التأخير).
3. سؤال واحد: "ما الذي يجعل الوقت الحالي غير مناسب؟"
القالب: [اعتراف] + [تكلفة التأخير] + [سؤال]`;
    }
    if (objectionType === "TRUST") {
      return `${header}
الإجراء الإلزامي — اعتراض الثقة:
1. قدّم دليلاً اجتماعياً من مصادر المعرفة (عميل / نتيجة حقيقية).
2. عرض تجربة أو ضمان إن وُجد.
3. سؤال واحد يُقرّب: "ما الذي سيجعلك أكثر اطمئناناً؟"
القالب: [دليل ملموس] + [ضمان/تجربة] + [سؤال]`;
    }
    // اعتراض عام
    return `${header}
الإجراء الإلزامي — اعتراض (${objectionType}):
1. اعترف بالاعتراض بجملة واحدة.
2. أعد تأطير المشكلة من زاوية العميل.
3. سؤال واحد يكشف السبب الحقيقي.
القالب: [اعتراف] + [إعادة تأطير] + [سؤال تشخيصي]`;
  }

  // ── OFFER / PRESENT_PRICE ──
  if (stage === "OFFER" || route === "PRESENT_OFFER" || nextAction === "PRESENT_PRICE") {
    return `${header}
الإجراء الإلزامي:
1. اذكر السعر والباقات مباشرة في السطر الأول لا مقدمات.
2. اربط الباقة بوضع العميل المحدد (ما ذكره من رسائل / فريق / مشكلة).
3. سؤال واحد يُقرّب القرار: "أيهما يناسبك أكثر؟" أو "متى تريد البدء؟"
القالب: [سعر + باقة مباشرة] + [ربط بوضع العميل] + [سؤال إغلاق]`;
  }

  // ── VALUE_BUILDING ──
  if (stage === "VALUE_BUILDING" || nextAction === "BUILD_VALUE") {
    return `${header}
الإجراء الإلزامي:
1. قدّم فائدة ملموسة بأرقام أو نتيجة واضحة (ليس ميزة تقنية).
2. اربطها بمشكلة ذكرها العميل أو وضعه المفهوم من السياق.
3. سؤال واحد يدفع للأمام.
القالب: [فائدة بنتيجة ملموسة] + [ربط بوضع العميل] + [سؤال]
مثال: "النظام يوفر على الفريق ساعتين يومياً في الرد — بالنسبة لوضعكم [كذا]، كيف تتعاملون مع هذا الحجم حالياً؟"`;
  }

  // ── QUALIFICATION ──
  if (stage === "QUALIFICATION" || nextAction === "ASK_QUALIFYING_QUESTION") {
    const questionMap: Record<string, string> = {
      messages_per_day: "كم رسالة تستقبلون يومياً تقريباً؟",
      team_size:        "كم شخص يرد على رسائل العملاء حالياً؟",
    };
    const q = missingFields.length > 0
      ? (questionMap[missingFields[0]] ?? "ما التحدي الأكبر الذي تواجهونه في التواصل مع العملاء؟")
      : "ما التحدي الأكبر الذي تواجهونه في التواصل مع العملاء؟";

    return `${header}
الإجراء الإلزامي:
1. ابدأ بجملة فائدة واحدة عن النظام (لا تتجاوز سطراً).
2. اسأل هذا السؤال تحديداً: "${q}"
3. سؤال واحد فقط — لا تسأل أكثر.
القالب: [جملة فائدة] + ["${q}"]`;
  }

  // ── DISCOVERY ──
  if (stage === "DISCOVERY") {
    return `${header}
الإجراء الإلزامي:
1. أجب على ما سأل عنه العميل بشكل مباشر ومفيد.
2. أضف جملة تكشف تكلفة المشكلة أو الفرصة الضائعة (pressure خفيف).
3. سؤال واحد يكشف حجم التحدي الحقيقي.
القالب: [إجابة مباشرة] + [تكلفة المشكلة] + [سؤال كشف]
مثال: "كثير من الشركات تخسر عملاء بسبب بطء الرد — كيف تتعاملون مع الرسائل خارج أوقات الدوام؟"`;
  }

  // ── DEFAULT / DIRECT_ANSWER ──
  return `${header}
الإجراء الإلزامي:
1. أجب على سؤال العميل بشكل مباشر ومفيد.
2. أضف جملة تربط الإجابة بفائدة ملموسة.
3. سؤال واحد فقط يساعد على التقدم.
القالب: [إجابة مباشرة] + [فائدة ملموسة] + [سؤال]`;
}

function buildSystemPrompt(input: {
  companyProfile:   CompanyProfile;
  knowledgeResults: Array<{ documentTitle: string; content: string; score: number }>;
  scoring:          ReturnType<typeof calculateScore>;
  routing:          ReturnType<typeof resolveRoute>;
  intent:           string;
  missingFields:    string[];
  hasObjection:     boolean;
  objectionType:    string;
  ctaButtons:       ReturnType<typeof buildCtaButtons>;
}): string {
  const {
    companyProfile: p, knowledgeResults, scoring, routing,
    intent, missingFields, hasObjection, objectionType, ctaButtons,
  } = input;

  const services  = p.services.map(s => `- ${s.name}: ${s.description} | السعر: ${s.price}`).join("\n");
  const knowledge = knowledgeResults.length
    ? knowledgeResults.map((r, i) => `[${i + 1}] ${r.documentTitle}:\n${r.content.slice(0, 400)}`).join("\n\n")
    : "لا توجد معلومات إضافية.";

  // ── 1. الهوية ──
  const identity = `[الهوية]
أنت مندوب مبيعات محترف لشركة "${p.name}". تتحدث بالعربية فقط. لا تذكر أنك AI أو نظام آلي.`;

  // ── 2. حالة العميل الحالية ──
  const customerState = `[حالة العميل — محلَّلة تلقائياً]
النية: ${intent}
الدرجة: ${scoring.score}/100
الحالة: ${scoring.temperature}
المرحلة: ${stageLabel(routing.stage)} (${routing.stage})
المسار: ${routing.route}
الخطوة: ${routing.nextAction}${hasObjection ? `\nالاعتراض: ${objectionType}` : ""}${missingFields.length ? `\nحقول مفقودة: ${missingFields.join(", ")}` : ""}${ctaButtons.length ? `\nCTA المقترح: ${ctaButtons.map(b => b.label).join(" | ")}` : ""}`;

  // ── 3. الحظر المطلق (Hard Stop) ──
  const prohibitions = `[قواعد الحظر المطلق — لا استثناءات]\n${buildHardProhibitions(routing.stage, routing.route, hasObjection)}`;

  // ── 4. صيغة الرد الإلزامية ──
  const strictFormat = `[صيغة الرد الإلزامية — STRICT FORMAT]
يجب أن يكون الرد مكوّن من:

ابدأ بإقناع مرتبط بكلام العميل.
ثم نتيجة واضحة مرتبطة بالمشكلة.
ثم سؤال واحد فقط في النهاية.

ممنوع:
- كتابة أكثر من 3 جمل
- كتابة أكثر من سؤال
- شرح النظام أو الميزات
- ذكر الباقات أو الأسعار
- استخدام كلام عام مثل "تحسين تجربة العملاء"
- ممنوع كتابة أي عناوين أو أقواس أو تسميات مثل [نقطة] أو [سؤال] أو [إجابة مباشرة]

يجب كتابة الرد كنص طبيعي فقط وكأنك تتحدث مع العميل مباشرة.
اكتب الرد مباشرة بدون أي عناوين أو أقواس.

إذا خالف الرد هذه الصيغة → يعتبر الرد غير صالح`;

  // ── 5. عقد التنفيذ الإلزامي ──
  const contract = buildExecutionContract(
    routing.stage, routing.route, routing.nextAction,
    scoring.temperature, hasObjection, objectionType, missingFields,
  );

  // ── 6. أسلوب الرد ──
  const tone = `[أسلوب الرد]
${p.tone || "ودود، احترافي، مباشر. 2-3 جمل فقط."}
- لا تبدأ بـ "بالطبع" أو "بالتأكيد" أو "شكراً لتواصلك" أو "أهلاً وسهلاً".
- الرد القصير المباشر أفضل من الرد الطويل العام.
- تحدث كإنسان محترف، ليس كنظام يقرأ قوائم.`;

  // ── 7. قواعد التصعيد ──
  const handoff = `[قواعد التصعيد]\n${p.handoffRule || "صعّد عند: طلب صريح لمندوب، شكوى، اعتراض معقد يتجاوز صلاحياتك."}`;

  // ── 8. معلومات الشركة ──
  const companyInfo = `[معلومات الشركة]
الاسم: ${p.name} | المجال: ${p.industry}
${p.description}
الموقع: ${p.location} | ساعات العمل: ${p.workingHours}

[الخدمات والأسعار]
${services}

[مصادر المعرفة — استخدمها فقط، لا تخترع]
${knowledge}`;

  // ترتيب الأقسام: الحظر أولاً → العقد → الهوية → الحالة → الأسلوب → الشركة
  return [
    prohibitions,
    "",
    strictFormat,
    "",
    contract,
    "",
    identity,
    "",
    customerState,
    "",
    tone,
    "",
    handoff,
    "",
    companyInfo,
  ].join("\n");
}




/* ─── Messages builder ─── */
function buildMessages(
  systemPrompt: string,
  history: HistoryMsg[],
  currentMessage: string,
  lead: { needsSummary?: string | null },
) {
  const hist = history.slice(-10).map(m => ({
    role: m.sender === "CUSTOMER" ? ("user" as const) : ("assistant" as const),
    content: m.body,
  }));
  const note = lead.needsSummary ? `\n[معلومات العميل: ${lead.needsSummary}]` : "";
  return [
    { role: "system" as const, content: systemPrompt },
    ...hist,
    { role: "user" as const, content: currentMessage + note },
  ];
}

/* ─── LLM caller ─── */
async function callLLM(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  companyProfile: CompanyProfile,
): Promise<string> {
  const provider = process.env.AI_PROVIDER ?? "groq";
  try {
    if (provider === "groq" && process.env.GROQ_API_KEY?.trim())     return await callGroq(messages);
    if (provider === "gemini" && process.env.GEMINI_API_KEY?.trim()) return await callGemini(messages);
    if (provider === "openrouter" && process.env.OPENROUTER_API_KEY?.trim()) return await callOpenRouter(messages);
  } catch (err) { console.error("[LLM] failed:", err); }
  return buildFallbackReply(companyProfile, messages[messages.length - 1]?.content ?? "");
}

async function callGroq(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): Promise<string> {
  const res  = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.GROQ_API_KEY ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.GROQ_MODEL ?? "llama-3.1-8b-instant", temperature: 0.7, max_tokens: 400, messages }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}`);
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Groq empty");
  return text;
}

async function callOpenRouter(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): Promise<string> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.OPENROUTER_API_KEY ?? ""}`,
      "content-type": "application/json",
      "http-referer": process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
      "x-title": process.env.OPENROUTER_APP_NAME ?? "AI Customer Agent",
    },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL ?? "openai/gpt-4o-mini",
      temperature: 0.7,
      max_tokens: 400,
      messages,
    }),
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}`);
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("OpenRouter empty");
  return text;
}

async function callGemini(messages: Array<{ role: "system" | "user" | "assistant"; content: string }>): Promise<string> {
  const systemMsg = messages.find(m => m.role === "system")?.content ?? "";
  const contents  = messages.filter(m => m.role !== "system").map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] }));
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL ?? "gemini-2.0-flash"}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
      body: JSON.stringify({ system_instruction: { parts: [{ text: systemMsg }] }, contents, generationConfig: { temperature: 0.7, maxOutputTokens: 400 } }),
    },
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = data.candidates?.[0]?.content?.parts?.map(p => p.text).join("").trim();
  if (!text) throw new Error("Gemini empty");
  return text;
}

function buildFallbackReply(profile: CompanyProfile, msg: string): string {
  if (/مرحبا|أهلا|السلام|هلا/u.test(msg)) return `أهلًا! يسعدني مساعدتك. كيف أقدر أخدمك اليوم؟`;
  return `شكراً لتواصلك مع ${profile.name}. هل تريد معرفة المزيد عن خدماتنا؟`;
}


