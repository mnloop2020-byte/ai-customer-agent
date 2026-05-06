"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type { CompanyProfile } from "@/domain/company";

/* ══ Types ══ */
interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  time: string;
  cta?: string[];
  isHuman?: boolean;
}

type PublicChatReply = { message: string; conversationId: string };
type ClientPublicPageProps = {
  companySlug: string;
  companyProfile: CompanyProfile;
};

/* ── Session helpers ── */
function getOrCreateVisitorSessionId(key: string) {
  const existing =
    typeof window !== "undefined" && window.localStorage.getItem(key);
  if (existing) return existing;
  const id =
    crypto.randomUUID?.() ??
    `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  if (typeof window !== "undefined") window.localStorage.setItem(key, id);
  return id;
}

function nowTime() {
  return new Intl.DateTimeFormat("ar", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

/* ── نية الشراء: رصد متى يعبّر العميل عن رغبة في الاشتراك ── */
function detectSubscriptionIntent(text: string): boolean {
  return /(أريد\s+(البدء|الاشتراك|الطلب|الشراء)|اشترك|سجّل|أبدأ\s+الآن|نعم\s+أريد|موافق|تمام|يلا\s+نبدأ)/iu.test(
    text
  );
}

/* ══ Main ══ */
export default function ClientPublicPage({
  companySlug,
  companyProfile,
}: ClientPublicPageProps) {
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMounted, setChatMounted] = useState(false);

  const openChat = useCallback(() => {
    setChatMounted(true);
    setTimeout(() => setChatOpen(true), 10);
  }, []);

  const toggleChat = useCallback(() => {
    if (!chatMounted) {
      setChatMounted(true);
      setTimeout(() => setChatOpen(true), 10);
      return;
    }
    setChatOpen((v) => !v);
  }, [chatMounted]);

  // بناء الردود السريعة من بيانات الشركة الحقيقية فقط
  const quickReplies: string[] = [];
  if (companyProfile.services[0])
    quickReplies.push(`ما سعر ${companyProfile.services[0].name}؟`);
  if (companyProfile.services[1])
    quickReplies.push(`ما هي ${companyProfile.services[1].name}؟`);
  if (companyProfile.workingHours) quickReplies.push("ما هي ساعات العمل؟");
  else if (companyProfile.location) quickReplies.push("أين موقعكم؟");
  if (quickReplies.length < 3) quickReplies.push("كيف أبدأ مع الخدمة؟");

  return (
    <div dir="rtl" style={{ fontFamily: "'Cairo', 'Tajawal', system-ui, sans-serif" }}>
      <GlobalStyles />
      <Navbar companyName={companyProfile.name} onChatOpen={openChat} />
      <HeroSection companyProfile={companyProfile} onChatOpen={openChat} />
      <ProblemSection />
      <SolutionSection companyProfile={companyProfile} />
      <PricingSection services={companyProfile.services} onChatOpen={openChat} />
      <CtaBanner onChatOpen={openChat} companyName={companyProfile.name} />
      <Footer companyProfile={companyProfile} />

      {/* Floating chat */}
      <div className="chat-widget">
        {chatMounted && (
          <ChatPanel
            open={chatOpen}
            onClose={() => setChatOpen(false)}
            companySlug={companySlug}
            companyProfile={companyProfile}
            quickReplies={quickReplies}
          />
        )}
        <button
          className={`chat-fab ${chatOpen ? "fab-open" : ""}`}
          onClick={toggleChat}
          aria-label="افتح المحادثة"
        >
          <span className="fab-icon-chat">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
          </span>
          <span className="fab-icon-close">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </span>
          {!chatOpen && <span className="fab-badge">1</span>}
          {!chatOpen && <span className="fab-ring" />}
        </button>
      </div>
    </div>
  );
}

/* ══ Chat Panel ══ */
function ChatPanel({
  open,
  onClose,
  companySlug,
  companyProfile,
  quickReplies,
}: {
  open: boolean;
  onClose: () => void;
  companySlug: string;
  companyProfile: CompanyProfile;
  quickReplies: string[];
}) {
 const storageKey  = `ai-chat:conv:${companySlug}`;
const visitorKey  = `ai-chat:visitor:${companySlug}`;
const nameKey     = `ai-chat:name:${companySlug}`;
const sessionKey  = `ai-chat:session:${companySlug}`;

// أنشئ session جديدة لكل زيارة (tab session)
// امسح المحادثة القديمة عند كل زيارة جديدة
useEffect(() => {
  if (typeof window === "undefined") return;
  const tabKey = `ai-chat:tab:${companySlug}`;
  if (!window.sessionStorage.getItem(tabKey)) {
    window.sessionStorage.setItem(tabKey, "1");
    window.localStorage.removeItem(storageKey);
  }
}, [companySlug, storageKey]);

  // ── الذاكرة بين الجلسات ──
  // استرجع الاسم المحفوظ محلياً (fallback للـ DB)
  const [rememberedName, setRememberedName] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(nameKey);
      if (saved) setRememberedName(saved);
    }
  }, [nameKey]);

  // رسالة الترحيب: مختلفة للعائدين
  const welcomeContent = rememberedName
    ? `مرحباً مجدداً ${rememberedName}! 👋 سعيد برؤيتك مرة أخرى. كيف يمكنني مساعدتك اليوم؟`
    : `مرحباً! 👋 أنا مساعد ${companyProfile.name}. كيف يمكنني مساعدتك اليوم؟`;

  const [messages, setMessages] = useState<Message[]>([
    {
      id:      "welcome",
      role:    "assistant",
      content: welcomeContent,
      time:    nowTime(),
      cta:     quickReplies,
    },
  ]);

  // أعد بناء رسالة الترحيب عند معرفة الاسم
  useEffect(() => {
    if (rememberedName) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === "welcome"
            ? {
                ...m,
                content: `مرحباً مجدداً ${rememberedName}! 👋 سعيد برؤيتك مرة أخرى. كيف يمكنني مساعدتك اليوم؟`,
              }
            : m
        )
      );
    }
  }, [rememberedName]);

  const [input, setInput]     = useState("");
  const [loading, setLoading] = useState(false);
  const [convId, setConvId]   = useState<string | null>(null);
  const [ctaUsed, setCtaUsed] = useState(false);

  // تتبع نية الاشتراك لإرسال رسالة متابعة
  const [subscriptionDetected, setSubscriptionDetected] = useState(false);

// ── Polling: جلب رسائل المندوب كل 4 ثوانٍ ──
useEffect(() => {
  if (!convId) return;
  const interval = setInterval(async () => {
    try {
      const vsid = typeof window !== "undefined" ? window.localStorage.getItem(visitorKey) : null;
      if (!vsid) return;
      const res = await fetch(`/api/public/chat/${companySlug}?conversationId=${convId}&visitorSessionId=${vsid}`);
      if (!res.ok) return;
      const data = await res.json() as { conversation?: { messages?: Array<{ id: string; sender: string; body: string }> } };
      if (!data.conversation?.messages) return;
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const newMsgs = data.conversation!.messages!
  .filter((m) => (m.sender === "HUMAN") && !existingIds.has(m.id))
         .map((m) => ({
            id: m.id,
            role: "assistant" as const,
            content: m.body,
            time: nowTime(),
            isHuman: true,
          }));
        return newMsgs.length ? [...prev, ...newMsgs] : prev;
      });
    } catch { /* صامت */ }
  }, 4000);
  return () => clearInterval(interval);
}, [convId, companySlug, visitorKey]);


  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef  = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined")
      setConvId(window.localStorage.getItem(storageKey));
  }, [storageKey]);

  useEffect(() => {
    if (open) {
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 120);
      setTimeout(() => inputRef.current?.focus(), 300);
    }
  }, [open, messages]);

  // ── إرسال رسالة المتابعة عند إغلاق الشات بعد نية الاشتراك ──
  useEffect(() => {
    if (!open && subscriptionDetected && convId) {
      const vsid =
        typeof window !== "undefined"
          ? window.localStorage.getItem(visitorKey)
          : null;
      if (!vsid) return;

      fetch(`/api/public/followup/${companySlug}`, {
        method:  "POST",
        headers: { "content-type": "application/json" },
        body:    JSON.stringify({
          conversationId:   convId,
          visitorSessionId: vsid,
          triggerType:      "subscription_intent",
        }),
      }).catch(() => {
        // صامت — المتابعة غير حرجة
      });

      setSubscriptionDetected(false);
    }
  }, [open, subscriptionDetected, convId, companySlug, visitorKey]);

  /* ─── إرسال رسالة ─── */
  const send = async (text?: string) => {
    const body = (text ?? input).trim();
    if (!body || loading) return;
    setInput("");
    setCtaUsed(true);

    // رصد نية الاشتراك
    if (detectSubscriptionIntent(body)) {
      setSubscriptionDetected(true);
    }

    const userMsg: Message = {
      id:      `u-${Date.now()}`,
      role:    "user",
      content: body,
      time:    nowTime(),
    };
    setMessages((p) => [...p, userMsg]);
    setLoading(true);

    try {
      const vsid = getOrCreateVisitorSessionId(visitorKey);
      const res  = await fetch(`/api/public/chat/${companySlug}`, {
        method:  "POST",
        headers: { "content-type": "application/json" },
        body:    JSON.stringify({
          body,
          visitorSessionId: vsid,
          conversationId:   convId ?? undefined,
        }),
      });
      if (!res.ok) throw new Error();

      const data = (await res.json()) as { reply: PublicChatReply };
      const newConvId = data.reply.conversationId;

      setConvId(newConvId);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(storageKey, newConvId);
      }

      // ── استخراج الاسم من رسالة العميل وحفظه للجلسات القادمة ──
      const extractedName = extractNameFromMessage(body);
      if (extractedName && typeof window !== "undefined") {
        window.localStorage.setItem(nameKey, extractedName);
        setRememberedName(extractedName);
      }

      // لا تعرض رسالة "رسالتك وصلت" كرد AI — الـ polling سيجلب رد المندوب
      const isEscalatedAck = data.reply.message === "رسالتك وصلت، المندوب سيرد عليك قريباً.";
      if (!isEscalatedAck) {
        setMessages((p) => [
          ...p,
          {
            id:      `a-${Date.now()}`,
            role:    "assistant",
            content: data.reply.message,
            time:    nowTime(),
          },
        ]);
      }
    } catch {
      setMessages((p) => [
        ...p,
        {
          id:      `e-${Date.now()}`,
          role:    "assistant",
          content: "تعذر إرسال الرسالة. جرّب مرة أخرى.",
          time:    nowTime(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`chat-panel ${open ? "panel-open" : "panel-closed"}`}
      role="dialog"
      aria-label="نافذة المحادثة"
    >
      {/* ─ Header ─ */}
      <div className="panel-header">
        <div className="panel-avatar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </div>
        <div className="panel-header-info">
          <span className="panel-name">مساعد {companyProfile.name}</span>
          <span className="panel-status">
            <span className="status-dot" />
            متاح الآن · يرد فوراً
          </span>
        </div>
        <button
          className="panel-close"
          onClick={onClose}
          aria-label="إغلاق"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* ─ Messages ─ */}
      <div className="panel-messages">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`msg-row ${msg.role === "user" ? "msg-row-user" : "msg-row-ai"}`}
          >
            {msg.role === "assistant" && (
              <div className="msg-ai-avatar">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </div>
            )}
            <div className="msg-col">
              <div
className={`msg-bubble ${msg.role === "user" ? "bubble-user" : msg.isHuman ? "bubble-human" : "bubble-ai"}`}              >
                {msg.content}
                <span className="msg-time">{msg.time}</span>
              </div>
              {/* CTA chips على رسالة الترحيب فقط */}
              {msg.role === "assistant" && msg.cta && !ctaUsed && (
                <div className="cta-row">
                  {msg.cta.map((c) => (
                    <button
                      key={c}
                      className="cta-chip"
                      onClick={() => send(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="msg-row msg-row-ai">
            <div className="msg-ai-avatar">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <div className="typing-bubble">
              <span className="dot" />
              <span className="dot" />
              <span className="dot" />
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* ─ Input ─ */}
      <div className="panel-input-area">
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="اكتب رسالتك..."
          className="panel-input"
          disabled={loading}
        />
        <button
          onClick={() => send()}
          disabled={!input.trim() || loading}
          className={`send-btn ${input.trim() && !loading ? "send-active" : ""}`}
          aria-label="إرسال"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ── استخراج الاسم من رسالة العميل ── */
function extractNameFromMessage(text: string): string | null {
  // أنماط شائعة: "اسمي محمد" / "أنا أحمد" / "اسمك عبدالله" / "My name is..."
  const patterns = [
    /اسمي\s+([^\s،,\.]{2,20})/u,
    /أنا\s+([^\s،,\.]{2,20})/u,
    /اسمك\s+([^\s،,\.]{2,20})/u,
    /my\s+name\s+is\s+([^\s,\.]{2,20})/iu,
    /i['']?m\s+([^\s,\.]{2,20})/iu,
    /يمكنك\s+مناداتي\s+([^\s،,\.]{2,20})/u,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const name = match[1].trim();
      // تصفية: لا يجب أن يكون كلمة شائعة
      const ignore = ["هنا", "مهتم", "معك", "الان", "الآن", "أريد", "ابدأ"];
      if (!ignore.includes(name)) return name;
    }
  }
  return null;
}

/* ══ Navbar ══ */
function Navbar({
  companyName,
  onChatOpen,
}: {
  companyName: string;
  onChatOpen: () => void;
}) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 30);
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);

  return (
    <header className={`navbar ${scrolled ? "navbar-scrolled" : ""}`}>
      <div className="nav-inner">
        <div className="nav-brand">
          <div className="brand-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
          </div>
          <div>
            <div className="brand-name">{companyName}</div>
            <div className="brand-tagline">مساعد مبيعات ذكي</div>
          </div>
        </div>
        <nav className="nav-links">
          {[["#problem", "المشكلة"], ["#solution", "الحل"], ["#pricing", "الباقات"]].map(
            ([href, label]) => (
              <a key={href} href={href} className="nav-link">
                {label}
              </a>
            )
          )}
        </nav>
        <button className="btn-nav" onClick={onChatOpen}>
          ابدأ المحادثة
        </button>
      </div>
    </header>
  );
}

/* ══ Hero ══ */
function HeroSection({
  companyProfile,
  onChatOpen,
}: {
  companyProfile: CompanyProfile;
  onChatOpen: () => void;
}) {
  return (
    <section className="hero-section">
      <div className="hero-blob hero-blob-1" />
      <div className="hero-blob hero-blob-2" />
      <div className="hero-content">
        <div className="hero-badge">
          <span className="live-dot" />
          يرد على عملائك الآن · 24/7
        </div>
        <h1 className="hero-h1">
          {companyProfile.industry
            ? `مساعد ذكي لـ ${companyProfile.industry}`
            : "حوّل كل محادثة"}
          <br />
          <span className="hero-accent">إلى فرصة بيع حقيقية</span>
        </h1>
        <p className="hero-sub">
          {companyProfile.description ||
            "مساعد ذكي يرد على عملائك فوراً، يفهم احتياجاتهم، ويرسل لك العملاء الجاهزين للشراء مباشرة."}
        </p>
        <div className="hero-actions">
          <button className="btn-hero-primary" onClick={onChatOpen}>
            ابدأ المحادثة مجاناً ←
          </button>
          <a href="#pricing" className="btn-hero-outline">
            شاهد الباقات
          </a>
        </div>
        <div className="hero-trust">
          {[
            { icon: "⚡", label: "رد فوري أقل من ثانية" },
            { icon: "🎯", label: "تأهيل تلقائي للعملاء" },
            {
              icon: "🔒",
              label: companyProfile.location || "خدمة موثوقة",
            },
          ].map((b) => (
            <div key={b.label} className="trust-item">
              <span>{b.icon}</span>
              <span>{b.label}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ══ Problem ══ */
function ProblemSection() {
  const items = [
    { icon: "📩", title: "رسائل بدون رد", desc: "العملاء ينتظرون ويذهبون لأن الرد يتأخر." },
    { icon: "💸", title: "فرص بيع ضائعة", desc: "كل ساعة تأخير تعني احتمال ذهاب العميل للمنافس." },
    { icon: "😓", title: "ضغط على الفريق", desc: "وقت فريقك يُهدر في تكرار نفس الإجابات يومياً." },
    { icon: "🌙", title: "لا غطاء خارج الدوام", desc: "العميل الليلي يذهب بدون رد — وصفقة لم تعرف بها." },
  ];
  return (
    <section id="problem" className="section">
      <div className="section-header">
        <span className="section-badge badge-red">المشكلة الحالية</span>
        <h2 className="section-title">لماذا تخسر عملاء كل يوم؟</h2>
        <p className="section-sub">
          معظم الشركات تفقد 60٪ من عملائها المحتملين بسبب التأخر في الرد.
        </p>
      </div>
      <div className="grid-4">
        {items.map((i) => (
          <div key={i.title} className="problem-card">
            <div className="card-icon-red">{i.icon}</div>
            <div className="card-title-red">{i.title}</div>
            <div className="card-desc-red">{i.desc}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ══ Solution ══ */
function SolutionSection({
  companyProfile,
}: {
  companyProfile: CompanyProfile;
}) {
  const items = [
    {
      icon: "🤖",
      title: "يرد فوراً على كل عميل",
      desc: `في أقل من ثانية — ${
        companyProfile.workingHours
          ? `وحتى خارج ساعات ${companyProfile.workingHours}`
          : "على مدار الساعة 24/7"
      }.`,
    },
    {
      icon: "🎯",
      title: "يؤهّل العملاء تلقائياً",
      desc: "يسأل الأسئلة الصحيحة ويحدد من هو جاهز للشراء بدون تدخل منك.",
    },
    {
      icon: "📊",
      title: "يرسل لك العملاء الساخنين",
      desc: "كل عميل مهتم يصل إليك مع ملخص كامل عن احتياجه وجاهزيته.",
    },
    {
      icon: "🌐",
      title: "يعمل طوال اليوم",
      desc: "ليلاً أو نهاراً، في الإجازات — لا يتعب ولا يخطئ.",
    },
  ];
  return (
    <section id="solution" className="section section-green">
      <div className="section-header">
        <span className="section-badge badge-green">الحل</span>
        <h2 className="section-title">
          مساعد يعمل بدلاً عنك على مدار الساعة
        </h2>
        <p className="section-sub">
          ركّز على إغلاق الصفقات، والمساعد يتولى الاستقبال والتأهيل لك.
        </p>
      </div>
      <div className="grid-4">
        {items.map((i) => (
          <div key={i.title} className="solution-card">
            <div className="card-icon-green">{i.icon}</div>
            <div className="card-title-green">{i.title}</div>
            <div className="card-desc-green">{i.desc}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ══ Pricing ══ */
function PricingSection({
  services,
  onChatOpen,
}: {
  services: CompanyProfile["services"];
  onChatOpen: () => void;
}) {
  // استخدم الخدمات الحقيقية فقط — بدون بيانات وهمية
  const plans = services.map((s, i) => ({
    name:     s.name,
    price:    s.price,
    desc:     s.description,
    featured: i === 1 || services.length === 1,
  }));

  if (plans.length === 0) return null; // لا تعرض القسم إذا لم تكن هناك خدمات

  return (
    <section id="pricing" className="section">
      <div className="section-header">
        <span className="section-badge badge-blue">الباقات والأسعار</span>
        <h2 className="section-title">اختر الباقة المناسبة</h2>
        <p className="section-sub">ابدأ اليوم وشاهد الفرق خلال أسبوع.</p>
      </div>
      <div className="pricing-grid">
        {plans.map((p) => (
          <div
            key={p.name}
            className={`pricing-card ${p.featured ? "pricing-featured" : ""}`}
          >
            {p.featured && (
              <div className="featured-tag">⭐ الأكثر طلباً</div>
            )}
            <div className="plan-name">{p.name}</div>
            <div className="plan-price">{p.price}</div>
            <p className="plan-desc">{p.desc}</p>
            <button
              className={p.featured ? "btn-plan-primary" : "btn-plan-outline"}
              onClick={onChatOpen}
            >
              {p.featured ? "ابدأ الآن ←" : "اختر هذه الباقة"}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ══ CTA Banner ══ */
function CtaBanner({
  onChatOpen,
  companyName,
}: {
  onChatOpen: () => void;
  companyName: string;
}) {
  return (
    <section className="cta-banner">
      <h2 className="cta-title">جرّب مساعد {companyName} الآن مجاناً</h2>
      <p className="cta-sub">
        لا حاجة لتسجيل. افتح المحادثة وشاهد كيف يرد المساعد على عملائك.
      </p>
      <button className="btn-cta-white" onClick={onChatOpen}>
        💬 ابدأ المحادثة الآن
      </button>
    </section>
  );
}

/* ══ Footer ══ */
function Footer({ companyProfile }: { companyProfile: CompanyProfile }) {
  return (
    <footer className="footer">
      <div className="footer-brand">
        <div className="footer-icon">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </div>
        <span className="footer-name">{companyProfile.name}</span>
      </div>
      {companyProfile.location && (
        <p className="footer-location">📍 {companyProfile.location}</p>
      )}
      {companyProfile.workingHours && (
        <p className="footer-hours">🕐 {companyProfile.workingHours}</p>
      )}
      <p className="footer-copy">
        © {new Date().getFullYear()} {companyProfile.name} — جميع الحقوق
        محفوظة
      </p>
    </footer>
  );
}

/* ══ Global Styles ══ */
function GlobalStyles() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap');
      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
      :root {
        --blue:      #2563eb; --blue-dark: #1d4ed8;
        --blue-dim:  #eff6ff; --blue-glow: rgba(37,99,235,0.18);
        --green:     #16a34a; --green-dim: #f0fdf4;
        --red-dim:   #fff1f1;
        --text-1:    #0d1117; --text-2: #3d4451; --text-3: #7c8494;
        --border:    #e4e7ed; --surface: #ffffff; --bg: #f4f6fa;
        --success:   #10b981; --r: 14px;
      }
      html { scroll-behavior: smooth; }
      body {
        background: var(--bg); color: var(--text-2);
        font-family: 'Cairo', system-ui, sans-serif;
        font-size: 15px; line-height: 1.7; overflow-x: hidden;
      }
      /* ── Navbar ── */
      .navbar { position: sticky; top: 0; z-index: 100; background: transparent; transition: background 200ms, backdrop-filter 200ms, box-shadow 200ms; }
      .navbar-scrolled { background: rgba(255,255,255,0.92); backdrop-filter: blur(20px); box-shadow: 0 1px 0 var(--border); }
      .nav-inner { max-width: 1100px; margin: 0 auto; padding: 12px 24px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
      .nav-brand { display: flex; align-items: center; gap: 10px; }
      .brand-icon { width: 34px; height: 34px; border-radius: 9px; background: var(--blue); display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px var(--blue-glow); flex-shrink: 0; }
      .brand-name { font-size: 14px; font-weight: 800; color: var(--text-1); line-height: 1.2; }
      .brand-tagline { font-size: 11px; color: var(--text-3); }
      .nav-links { display: flex; gap: 2px; align-items: center; }
      .nav-link { padding: 6px 13px; border-radius: 8px; font-size: 13.5px; font-weight: 500; color: var(--text-2); text-decoration: none; transition: color 130ms, background 130ms; }
      .nav-link:hover { color: var(--blue); background: var(--blue-dim); }
      .btn-nav { background: var(--blue); color: #fff; border: none; border-radius: 9px; padding: 8px 18px; font-size: 13.5px; font-weight: 700; cursor: pointer; font-family: inherit; transition: background 130ms, transform 100ms; }
      .btn-nav:hover { background: var(--blue-dark); transform: translateY(-1px); }
      /* ── Hero ── */
      .hero-section { background: linear-gradient(155deg, #eef3ff 0%, #f4f6fa 45%, #edfaf5 100%); padding: 88px 24px 96px; text-align: center; position: relative; overflow: hidden; }
      .hero-blob { position: absolute; border-radius: 50%; pointer-events: none; filter: blur(60px); opacity: 0.45; }
      .hero-blob-1 { width: 400px; height: 400px; top: -120px; right: -80px; background: radial-gradient(circle, rgba(37,99,235,0.15) 0%, transparent 70%); }
      .hero-blob-2 { width: 300px; height: 300px; bottom: -80px; left: -60px; background: radial-gradient(circle, rgba(16,185,129,0.12) 0%, transparent 70%); }
      .hero-content { max-width: 720px; margin: 0 auto; position: relative; }
      .hero-badge { display: inline-flex; align-items: center; gap: 7px; background: #fff; border: 1px solid #bfdbfe; border-radius: 20px; padding: 5px 14px; font-size: 12.5px; font-weight: 600; color: var(--blue); margin-bottom: 22px; box-shadow: 0 2px 10px var(--blue-glow); animation: floatBadge 4s ease-in-out infinite; }
      .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); flex-shrink: 0; animation: pulseDot 2s ease-in-out infinite; }
      .hero-h1 { font-size: clamp(28px, 5vw, 50px); font-weight: 900; color: var(--text-1); line-height: 1.2; letter-spacing: -0.03em; margin-bottom: 18px; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.1s both; }
      .hero-accent { color: var(--blue); }
      .hero-sub { font-size: clamp(14px, 2vw, 17px); color: var(--text-3); max-width: 540px; margin: 0 auto 32px; line-height: 1.8; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.18s both; }
      .hero-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-bottom: 36px; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.26s both; }
      .btn-hero-primary { background: var(--blue); color: #fff; border: none; border-radius: 12px; padding: 14px 32px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; box-shadow: 0 6px 20px var(--blue-glow); transition: background 130ms, transform 100ms, box-shadow 130ms; }
      .btn-hero-primary:hover { background: var(--blue-dark); transform: translateY(-2px); box-shadow: 0 10px 28px var(--blue-glow); }
      .btn-hero-outline { background: transparent; color: var(--blue); border: 2px solid var(--blue); border-radius: 12px; padding: 14px 32px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; text-decoration: none; display: inline-flex; align-items: center; transition: background 130ms, transform 100ms; }
      .btn-hero-outline:hover { background: var(--blue-dim); transform: translateY(-2px); }
      .hero-trust { display: flex; gap: 24px; justify-content: center; flex-wrap: wrap; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.34s both; }
      .trust-item { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-3); font-weight: 500; }
      /* ── Sections ── */
      .section { padding: 72px 24px; max-width: 1100px; margin: 0 auto; }
      .section-green { max-width: 100%; background: linear-gradient(155deg, var(--green-dim) 0%, #f4f6fa 100%); padding: 72px 24px; }
      .section-green > .section-header, .section-green > .grid-4 { max-width: 1100px; margin-left: auto; margin-right: auto; }
      .section-header { text-align: center; margin-bottom: 48px; }
      .section-badge { display: inline-block; border-radius: 20px; padding: 4px 14px; font-size: 12px; font-weight: 700; margin-bottom: 14px; letter-spacing: 0.04em; }
      .badge-red   { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
      .badge-green { background: #f0fdf4; color: #15803d; border: 1px solid #bbf7d0; }
      .badge-blue  { background: var(--blue-dim); color: var(--blue); border: 1px solid #bfdbfe; }
      .section-title { font-size: clamp(22px, 3.5vw, 34px); font-weight: 800; color: var(--text-1); letter-spacing: -0.02em; margin-bottom: 12px; }
      .section-sub { font-size: 15px; color: var(--text-3); max-width: 480px; margin: 0 auto; }
      .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; }
      /* ── Cards ── */
      .problem-card { background: #fff8f8; border: 1px solid #fecaca; border-radius: 14px; padding: 18px; transition: border-color 140ms, transform 140ms; }
      .problem-card:hover { border-color: #f87171; transform: translateY(-2px); }
      .card-icon-red { font-size: 22px; margin-bottom: 10px; }
      .card-title-red { font-size: 14px; font-weight: 700; color: #991b1b; margin-bottom: 5px; }
      .card-desc-red  { font-size: 13px; color: #b91c1c; line-height: 1.55; }
      .solution-card { background: #fff; border: 1px solid #bbf7d0; border-radius: 14px; padding: 18px; transition: border-color 140ms, transform 140ms; }
      .solution-card:hover { border-color: #4ade80; transform: translateY(-2px); }
      .card-icon-green  { font-size: 22px; margin-bottom: 10px; }
      .card-title-green { font-size: 14px; font-weight: 700; color: #14532d; margin-bottom: 5px; }
      .card-desc-green  { font-size: 13px; color: #15803d; line-height: 1.55; }
      /* ── Pricing ── */
      .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; max-width: 780px; margin: 0 auto; align-items: start; }
      .pricing-card { background: var(--surface); border: 1.5px solid var(--border); border-radius: 18px; padding: 28px 24px; position: relative; overflow: hidden; transition: border-color 160ms, box-shadow 160ms, transform 160ms; }
      .pricing-card:hover { border-color: var(--blue); box-shadow: 0 8px 28px var(--blue-glow); transform: translateY(-4px); }
      .pricing-featured { border-color: var(--blue); box-shadow: 0 4px 20px var(--blue-glow); }
      .featured-tag { position: absolute; top: 0; left: 0; right: 0; background: var(--blue); color: #fff; text-align: center; font-size: 12px; font-weight: 700; padding: 5px; letter-spacing: 0.04em; }
      .plan-name  { font-size: 13px; font-weight: 700; color: var(--text-3); margin-bottom: 6px; margin-top: 24px; }
      .plan-price { font-size: 38px; font-weight: 900; color: var(--text-1); letter-spacing: -0.04em; margin-bottom: 6px; }
      .plan-desc  { font-size: 13px; color: var(--text-3); line-height: 1.55; margin-bottom: 22px; }
      .btn-plan-primary { width: 100%; background: var(--blue); color: #fff; border: none; border-radius: 10px; padding: 11px; font-size: 14px; font-weight: 700; cursor: pointer; font-family: inherit; transition: background 130ms; }
      .btn-plan-primary:hover { background: var(--blue-dark); }
      .btn-plan-outline { width: 100%; background: transparent; color: var(--blue); border: 2px solid var(--blue); border-radius: 10px; padding: 11px; font-size: 14px; font-weight: 700; cursor: pointer; font-family: inherit; transition: background 130ms; }
      .btn-plan-outline:hover { background: var(--blue-dim); }
      /* ── CTA Banner ── */
      .cta-banner { background: linear-gradient(135deg, #1e3a8a 0%, var(--blue) 100%); padding: 64px 24px; text-align: center; }
      .cta-title { font-size: clamp(22px, 3vw, 32px); font-weight: 800; color: #fff; letter-spacing: -0.02em; margin-bottom: 12px; }
      .cta-sub   { font-size: 15px; color: rgba(255,255,255,0.72); margin-bottom: 28px; line-height: 1.7; }
      .btn-cta-white { background: #fff; color: var(--blue); border: none; border-radius: 12px; padding: 14px 36px; font-size: 15px; font-weight: 800; cursor: pointer; font-family: inherit; box-shadow: 0 8px 24px rgba(0,0,0,0.15); transition: transform 130ms, box-shadow 130ms; }
      .btn-cta-white:hover { transform: translateY(-2px); box-shadow: 0 12px 32px rgba(0,0,0,0.2); }
      /* ── Footer ── */
      .footer { background: var(--text-1); color: rgba(255,255,255,0.45); text-align: center; padding: 32px 24px; font-size: 13px; }
      .footer-brand { display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 10px; }
      .footer-icon { width: 26px; height: 26px; border-radius: 7px; background: var(--blue); display: flex; align-items: center; justify-content: center; }
      .footer-name { color: #fff; font-weight: 700; font-size: 14px; }
      .footer-location, .footer-hours { margin-bottom: 4px; }
      .footer-copy { margin-top: 10px; }
      /* ══ CHAT WIDGET ══ */
      .chat-widget { position: fixed; bottom: 24px; left: 24px; z-index: 9999; }
      .chat-fab { width: 62px; height: 62px; border-radius: 50%; background: var(--blue); color: #fff; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 6px 24px var(--blue-glow), 0 2px 8px rgba(0,0,0,0.14); transition: transform 220ms cubic-bezier(0.34,1.56,0.64,1), box-shadow 220ms; position: relative; font-family: inherit; outline: none; }
      .chat-fab:hover { transform: scale(1.1); box-shadow: 0 10px 32px var(--blue-glow); }
      .chat-fab:active { transform: scale(0.96); }
      .fab-icon-chat, .fab-icon-close { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; transition: opacity 200ms, transform 200ms; }
      .chat-fab .fab-icon-close { opacity: 0; transform: rotate(-90deg) scale(0.7); }
      .chat-fab .fab-icon-chat  { opacity: 1; transform: rotate(0deg) scale(1); }
      .chat-fab.fab-open .fab-icon-chat  { opacity: 0; transform: rotate(90deg) scale(0.7); }
      .chat-fab.fab-open .fab-icon-close { opacity: 1; transform: rotate(0deg) scale(1); }
      .fab-badge { position: absolute; top: 1px; right: 1px; width: 18px; height: 18px; border-radius: 50%; background: #ef4444; border: 2px solid #fff; font-size: 9px; color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; animation: badgePop 0.4s cubic-bezier(0.34,1.56,0.64,1) both; }
      .fab-ring { position: absolute; inset: -4px; border-radius: 50%; border: 2px solid rgba(37,99,235,0.4); animation: ringPulse 2.5s ease-in-out infinite; }
      /* ── Chat Panel ── */
      .chat-panel {
        position: fixed;
        bottom: 100px; left: 24px;
        width: min(460px, calc(100vw - 32px));
        height: min(640px, calc(100vh - 130px));
        background: #fff; border-radius: 24px;
        border: 1px solid var(--border);
        box-shadow: 0 32px 80px rgba(0,0,0,0.18), 0 8px 24px rgba(0,0,0,0.08);
        display: flex; flex-direction: column; overflow: hidden;
        transform-origin: bottom left;
        transition:
          opacity 320ms cubic-bezier(0.16,1,0.3,1),
          transform 320ms cubic-bezier(0.16,1,0.3,1),
          visibility 320ms;
      }
      .panel-open  { opacity: 1; transform: scale(1) translateY(0); pointer-events: all; visibility: visible; }
      .panel-closed{ opacity: 0; transform: scale(0.85) translateY(24px); pointer-events: none; visibility: hidden; }
      /* Panel header */
      .panel-header { display: flex; align-items: center; gap: 11px; padding: 16px 18px; background: linear-gradient(135deg, #1e3a8a 0%, var(--blue) 100%); flex-shrink: 0; }
      .panel-avatar { width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.2); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
      .panel-header-info { flex: 1; }
      .panel-name   { display: block; font-size: 14px; font-weight: 700; color: #fff; }
      .panel-status { display: flex; align-items: center; gap: 5px; font-size: 11px; color: rgba(255,255,255,0.72); }
      .status-dot   { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; animation: pulseDot 2s ease-in-out infinite; flex-shrink: 0; }
      .panel-close  { background: rgba(255,255,255,0.15); border: none; border-radius: 8px; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; cursor: pointer; color: #fff; transition: background 130ms; flex-shrink: 0; }
      .panel-close:hover { background: rgba(255,255,255,0.25); }
      /* Messages */
      .panel-messages { flex: 1; overflow-y: auto; padding: 16px 14px; display: flex; flex-direction: column; gap: 12px; background: #f8fafc; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
      .msg-row      { display: flex; gap: 8px; align-items: flex-end; }
      .msg-row-ai   { justify-content: flex-start; }
      .msg-row-user { justify-content: flex-end; }
      .msg-ai-avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--blue); flex-shrink: 0; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px var(--blue-glow); }
      .msg-col { display: flex; flex-direction: column; gap: 6px; max-width: 78%; }
      .msg-bubble { padding: 10px 13px; font-size: 13.5px; line-height: 1.6; position: relative; animation: msgPop 0.25s cubic-bezier(0.34,1.56,0.64,1) both; }
      .bubble-ai   { background: #fff; border: 1px solid var(--border); border-radius: 16px 16px 16px 4px; color: var(--text-1); box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
.bubble-user { background: linear-gradient(135deg, var(--blue) 0%, #1d4ed8 100%); border-radius: 16px 16px 4px 16px; color: #fff; box-shadow: 0 4px 12px var(--blue-glow); }
      .bubble-human { background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); border-radius: 16px 16px 16px 4px; color: #fff; box-shadow: 0 4px 12px rgba(124,58,237,0.3); }      .msg-time { display: block; font-size: 9.5px; margin-top: 4px; opacity: 0.55; }
      /* CTA chips */
      .cta-row { display: flex; flex-wrap: wrap; gap: 6px; }
      .cta-chip { background: var(--blue-dim); color: var(--blue); border: 1px solid #bfdbfe; border-radius: 20px; padding: 4px 12px; font-size: 12px; font-weight: 600; cursor: pointer; font-family: inherit; transition: background 120ms, border-color 120ms; white-space: nowrap; }
      .cta-chip:hover { background: #dbeafe; border-color: var(--blue); }
      /* Typing */
      .typing-bubble { display: flex; align-items: center; gap: 4px; padding: 11px 15px; background: #fff; border: 1px solid var(--border); border-radius: 16px 16px 16px 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); animation: typingDot 1.2s ease-in-out infinite; }
      .dot:nth-child(2) { animation-delay: 0.2s; }
      .dot:nth-child(3) { animation-delay: 0.4s; }
      /* Input area */
      .panel-input-area { padding: 10px 12px; border-top: 1px solid var(--border); background: #fff; display: flex; gap: 8px; align-items: center; flex-shrink: 0; }
      .panel-input { flex: 1; border: 1.5px solid var(--border); border-radius: 12px; padding: 9px 13px; font-size: 13.5px; color: var(--text-1); background: #f8fafc; outline: none; font-family: inherit; transition: border-color 140ms; }
      .panel-input:focus { border-color: var(--blue); background: #fff; }
      .send-btn { width: 40px; height: 40px; border-radius: 11px; background: var(--border); color: var(--text-3); border: none; cursor: default; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: background 130ms, color 130ms, transform 100ms; font-family: inherit; }
      .send-btn.send-active { background: var(--blue); color: #fff; cursor: pointer; box-shadow: 0 3px 10px var(--blue-glow); }
      .send-btn.send-active:hover { background: var(--blue-dark); transform: scale(1.07); }
      /* ── Animations ── */
      @keyframes fadeUp    { from { opacity: 0; transform: translateY(22px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes floatBadge{ 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
      @keyframes pulseDot  { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.75); } }
      @keyframes ringPulse { 0% { transform: scale(1); opacity: 0.7; } 70% { transform: scale(1.35); opacity: 0; } 100% { transform: scale(1.35); opacity: 0; } }
      @keyframes badgePop  { from { transform: scale(0); } to { transform: scale(1); } }
      @keyframes msgPop    { from { opacity: 0; transform: scale(0.9) translateY(6px); } to { opacity: 1; transform: scale(1) translateY(0); } }
      @keyframes typingDot { 0%, 60%, 100% { transform: translateY(0); opacity: 0.4; } 30% { transform: translateY(-5px); opacity: 1; } }

      /* ── Mobile ── */
    @media (max-width: 640px) {
  .nav-links { display: none; }
  .chat-widget { bottom: 16px; left: 0; right: 0; display: flex; justify-content: center; }
  .chat-fab { width: 56px; height: 56px; position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); }
  .chat-fab:hover { transform: translateX(-50%) scale(1.1); }
  .chat-panel {
    position: fixed;
    left: 8px; right: 8px;
    width: calc(100vw - 16px);
    bottom: 84px;
    height: calc(100vh - 110px);
    border-radius: 20px;
  }
}
    `}</style>
  );
}