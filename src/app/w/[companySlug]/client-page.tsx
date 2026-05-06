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
type PublicChatMessage = {
  id: string;
  sender: "CUSTOMER" | "AI" | "HUMAN" | "SYSTEM";
  body: string;
  createdAt?: string;
};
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

/* ── نية الشراء ── */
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
  const [showBubble, setShowBubble] = useState(false);

  // إظهار الـ intro bubble بعد 3 ثوان
  useEffect(() => {
    const t = setTimeout(() => setShowBubble(true), 3000);
    return () => clearTimeout(t);
  }, []);

  const openChat = useCallback(() => {
    setChatMounted(true);
    setShowBubble(false);
    setTimeout(() => setChatOpen(true), 10);
  }, []);

  const toggleChat = useCallback(() => {
    if (!chatMounted) {
      setChatMounted(true);
      setShowBubble(false);
      setTimeout(() => setChatOpen(true), 10);
      return;
    }
    setShowBubble(false);
    setChatOpen((v) => !v);
  }, [chatMounted]);

  // بناء الردود السريعة من بيانات الشركة الحقيقية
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
      <Navbar companyName={companyProfile.name} />
      <HeroSection companyProfile={companyProfile} onChatOpen={openChat} />
      <TrustBar />
      <ComparisonSection />
      <WorkflowSection />
      <FeaturesSection />
      <PricingSection services={companyProfile.services} onChatOpen={openChat} />
      <CtaBanner onChatOpen={openChat} companyName={companyProfile.name} />
      <Footer companyProfile={companyProfile} />

      {/* ── Floating AI Assistant — نقطة واحدة فقط ── */}
      <div className="chat-widget">
        {/* Intro Bubble */}
        {showBubble && !chatOpen && (
          <div className="intro-bubble" onClick={openChat}>
            <div className="intro-bubble-dot" />
            <span>كيف يمكنني مساعدتك؟ 👋</span>
            <button
              className="intro-bubble-close"
              onClick={(e) => { e.stopPropagation(); setShowBubble(false); }}
              aria-label="إغلاق"
            >×</button>
          </div>
        )}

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
            {/* AI spark icon */}
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z" fill="rgba(255,255,255,0.15)"/>
              <path d="M9.5 15.5L7 13l1.5-1.5 1 1 3-3L14 11l-4.5 4.5z" fill="#fff" opacity="0.9"/>
              <path d="M15 8.5c0 .83-.67 1.5-1.5 1.5S12 9.33 12 8.5 12.67 7 13.5 7 15 7.67 15 8.5z" fill="#fff"/>
              <circle cx="12" cy="12" r="9.5" stroke="rgba(255,255,255,0.3)" strokeWidth="1"/>
            </svg>
          </span>
          <span className="fab-icon-close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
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
  const storageKey = `ai-chat:conv:${companySlug}`;
  const visitorKey = `ai-chat:visitor:${companySlug}`;
  const nameKey    = `ai-chat:name:${companySlug}`;

  const [rememberedName, setRememberedName] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(nameKey);
      if (saved) setRememberedName(saved);
    }
  }, [nameKey]);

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

  useEffect(() => {
    if (rememberedName) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === "welcome"
            ? { ...m, content: `مرحباً مجدداً ${rememberedName}! 👋 سعيد برؤيتك مرة أخرى. كيف يمكنني مساعدتك اليوم؟` }
            : m
        )
      );
    }
  }, [rememberedName]);

  const [input, setInput]     = useState("");
  const [loading, setLoading] = useState(false);
  const [convId, setConvId]   = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(storageKey)
  );
  const [ctaUsed, setCtaUsed] = useState(false);
  const [subscriptionDetected, setSubscriptionDetected] = useState(false);
  const lastCustomerSentAtRef = useRef<number | null>(null);
  const seenHumanMessageIdsRef = useRef<Set<string>>(new Set());

  // Polling: جلب رسائل المندوب
  useEffect(() => {
    if (!convId) return;
    const interval = setInterval(async () => {
      try {
        const vsid = typeof window !== "undefined" ? window.localStorage.getItem(visitorKey) : null;
        if (!vsid) return;
        const res = await fetch(`/api/public/chat/${companySlug}?conversationId=${convId}&visitorSessionId=${vsid}`);
        if (!res.ok) return;
        const data = await res.json() as { conversation?: { messages?: PublicChatMessage[] } };
        if (!data.conversation?.messages) return;
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const newMsgs = data.conversation!.messages!
            .filter((m) => {
              if (m.sender !== "HUMAN") return false;
              if (existingIds.has(m.id) || seenHumanMessageIdsRef.current.has(m.id)) return false;

              const lastCustomerSentAt = lastCustomerSentAtRef.current;
              if (!lastCustomerSentAt) {
                seenHumanMessageIdsRef.current.add(m.id);
                return false;
              }

              const messageTime = m.createdAt ? Date.parse(m.createdAt) : Date.now();
              if (Number.isFinite(messageTime) && messageTime < lastCustomerSentAt) {
                seenHumanMessageIdsRef.current.add(m.id);
                return false;
              }

              seenHumanMessageIdsRef.current.add(m.id);
              return true;
            })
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
    if (open) {
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 120);
      setTimeout(() => inputRef.current?.focus(), 300);
    }
  }, [open, messages]);

  useEffect(() => {
    if (!open && subscriptionDetected && convId) {
      const vsid = typeof window !== "undefined" ? window.localStorage.getItem(visitorKey) : null;
      if (!vsid) return;
      fetch(`/api/public/followup/${companySlug}`, {
        method:  "POST",
        headers: { "content-type": "application/json" },
        body:    JSON.stringify({ conversationId: convId, visitorSessionId: vsid, triggerType: "subscription_intent" }),
      }).catch(() => {});
      setSubscriptionDetected(false);
    }
  }, [open, subscriptionDetected, convId, companySlug, visitorKey]);

  const send = async (text?: string) => {
    const body = (text ?? input).trim();
    if (!body || loading) return;
    setInput("");
    setCtaUsed(true);
    if (detectSubscriptionIntent(body)) setSubscriptionDetected(true);
    lastCustomerSentAtRef.current = Date.now();

    const userMsg: Message = { id: `u-${Date.now()}`, role: "user", content: body, time: nowTime() };
    setMessages((p) => [...p, userMsg]);
    setLoading(true);

    try {
      const vsid = getOrCreateVisitorSessionId(visitorKey);
      const res  = await fetch(`/api/public/chat/${companySlug}`, {
        method:  "POST",
        headers: { "content-type": "application/json" },
        body:    JSON.stringify({ body, visitorSessionId: vsid, conversationId: convId ?? undefined }),
      });
      if (!res.ok) throw new Error();

      const data = (await res.json()) as { reply: PublicChatReply };
      const newConvId = data.reply.conversationId;
      setConvId(newConvId);
      if (typeof window !== "undefined") window.localStorage.setItem(storageKey, newConvId);

      const extractedName = extractNameFromMessage(body);
      if (extractedName && typeof window !== "undefined") {
        window.localStorage.setItem(nameKey, extractedName);
        setRememberedName(extractedName);
      }

      const isEscalatedAck = data.reply.message === "رسالتك وصلت، المندوب سيرد عليك قريباً.";
      if (!isEscalatedAck) {
        setMessages((p) => [...p, { id: `a-${Date.now()}`, role: "assistant", content: data.reply.message, time: nowTime() }]);
      }
    } catch {
      setMessages((p) => [...p, { id: `e-${Date.now()}`, role: "assistant", content: "تعذر إرسال الرسالة. جرّب مرة أخرى.", time: nowTime() }]);
    } finally {
      setLoading(false);
    }
  };

  // Quick action starters
  const starters = [
    { emoji: "🎯", text: "أريد زيادة العملاء" },
    { emoji: "🤖", text: "أريد أتمتة الردود" },
    { emoji: "📈", text: "أريد تنظيم العملاء" },
    { emoji: "💬", text: "أريد متابعة تلقائية" },
  ];

  return (
    <div className={`chat-panel ${open ? "panel-open" : "panel-closed"}`} role="dialog" aria-label="نافذة المحادثة">
      {/* Header */}
      <div className="panel-header">
        <div className="panel-avatar">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" fill="rgba(255,255,255,0.15)"/>
            <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </div>
        <div className="panel-header-info">
          <span className="panel-name">مساعد {companyProfile.name}</span>
          <span className="panel-status">
            <span className="status-dot" />
            متاح الآن · يرد فوراً
          </span>
        </div>
        <button className="panel-close" onClick={onClose} aria-label="إغلاق">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Messages */}
      <div className="panel-messages">
        {messages.map((msg) => (
          <div key={msg.id} className={`msg-row ${msg.role === "user" ? "msg-row-user" : "msg-row-ai"}`}>
            {msg.role === "assistant" && (
              <div className="msg-ai-avatar">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                  <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
            )}
            <div className="msg-col">
              <div className={`msg-bubble ${msg.role === "user" ? "bubble-user" : msg.isHuman ? "bubble-human" : "bubble-ai"}`}>
                {msg.content}
                <span className="msg-time">{msg.time}</span>
              </div>
              {/* Quick starter cards — على رسالة الترحيب فقط وقبل أي رد */}
              {msg.role === "assistant" && msg.cta && !ctaUsed && (
                <div className="starters-grid">
                  {starters.map((s) => (
                    <button key={s.text} className="starter-card" onClick={() => send(s.text)}>
                      <span className="starter-emoji">{s.emoji}</span>
                      <span className="starter-text">{s.text}</span>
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
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div className="typing-bubble">
              <span className="dot" /><span className="dot" /><span className="dot" />
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="panel-input-area">
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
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
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
      </div>
    </div>
  );
}

/* ── استخراج الاسم ── */
function extractNameFromMessage(text: string): string | null {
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
      const ignore = ["هنا", "مهتم", "معك", "الان", "الآن", "أريد", "ابدأ"];
      if (!ignore.includes(name)) return name;
    }
  }
  return null;
}

/* ══ Navbar ══ */
function Navbar({ companyName }: { companyName: string }) {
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
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <div>
            <div className="brand-name">{companyName}</div>
            <div className="brand-tagline">نظام مبيعات ذكي</div>
          </div>
        </div>
        <nav className="nav-links">
          {[["#comparison", "لماذا نحن؟"], ["#workflow", "كيف يعمل؟"], ["#features", "المزايا"], ["#pricing", "الباقات"]].map(
            ([href, label]) => (
              <a key={href} href={href} className="nav-link">{label}</a>
            )
          )}
        </nav>
        {/* لا يوجد زر دردشة في الـ Navbar — الـ FAB هو نقطة الدخول الوحيدة */}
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
          يعمل الآن · 24/7 · رد في أقل من ثانية
        </div>

        <h1 className="hero-h1">
          {companyProfile.industry
            ? `حوّل عملاء ${companyProfile.industry}`
            : "حوّل كل محادثة"}
          <br />
          <span className="hero-accent">إلى صفقة مغلقة — تلقائياً</span>
        </h1>

        <p className="hero-sub">
          {companyProfile.description ||
            "نظام ذكاء اصطناعي يستقبل عملاءك، يفهم احتياجاتهم، يؤهّلهم ويصنّفهم، ثم يرسل لك فقط من هو جاهز للشراء."}
        </p>

        <div className="hero-pills">
          {["تأهيل تلقائي", "Lead Scoring", "متابعة ذكية", "ربط CRM", "تحويل للمندوب"].map((p) => (
            <span key={p} className="hero-pill">{p}</span>
          ))}
        </div>

        <div className="hero-actions">
          <button className="btn-hero-primary" onClick={onChatOpen}>
            جرّب المساعد الذكي ←
          </button>
          <a href="#workflow" className="btn-hero-outline">
            شاهد كيف يعمل
          </a>
        </div>

        <div className="hero-trust">
          {[
            { icon: "⚡", label: "رد فوري أقل من ثانية" },
            { icon: "🎯", label: "تأهيل تلقائي للعملاء" },
            { icon: "📊", label: "تقارير وتحليلات لحظية" },
          ].map((b) => (
            <div key={b.label} className="trust-item">
              <span>{b.icon}</span><span>{b.label}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ══ Trust Bar ══ */
function TrustBar() {
  const stats = [
    { num: "< 1ث", label: "وقت الرد" },
    { num: "24/7", label: "متاح دائماً" },
    { num: "3×", label: "معدل التحويل" },
    { num: "14+", label: "مرحلة ذكية" },
  ];
  return (
    <div className="trust-bar">
      <div className="trust-bar-inner">
        {stats.map((s) => (
          <div key={s.label} className="trust-stat">
            <div className="trust-num">{s.num}</div>
            <div className="trust-label">{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ══ Comparison Section ══ */
function ComparisonSection() {
  const rows = [
    { feature: "الرد على العملاء", basic: "✓ نعم", smart: "✓ فوري أقل من ثانية" },
    { feature: "فهم نية العميل", basic: "✗ لا", smart: "✓ تلقائي بالذكاء الاصطناعي" },
    { feature: "تأهيل العملاء", basic: "✗ لا", smart: "✓ أسئلة ذكية موجّهة" },
    { feature: "Lead Scoring", basic: "✗ لا", smart: "✓ نقاط تلقائية لكل عميل" },
    { feature: "متابعة تلقائية", basic: "✗ لا", smart: "✓ تسلسل متابعة كامل" },
    { feature: "ربط CRM", basic: "✗ لا", smart: "✓ تحديث فوري" },
    { feature: "تحويل للمندوب", basic: "✗ لا", smart: "✓ عند الحاجة تلقائياً" },
    { feature: "تحليلات وتقارير", basic: "✗ لا", smart: "✓ Dashboard كامل" },
  ];

  return (
    <section id="comparison" className="section">
      <div className="section-header">
        <span className="section-badge badge-violet">لماذا نحن؟</span>
        <h2 className="section-title">ليس مجرد Chatbot</h2>
        <p className="section-sub">نظام تشغيل مبيعات متكامل — يختلف جوهرياً عن أي chatbot عادي</p>
      </div>

      <div className="comparison-table-wrap">
        <div className="comparison-table">
          {/* Header */}
          <div className="comp-header-row">
            <div className="comp-cell comp-cell-feature">الميزة</div>
            <div className="comp-cell comp-cell-basic">
              <span className="comp-col-label comp-col-basic">Chatbot عادي</span>
            </div>
            <div className="comp-cell comp-cell-smart">
              <span className="comp-col-label comp-col-smart">✦ نظامنا الذكي</span>
            </div>
          </div>

          {rows.map((r, i) => (
            <div key={r.feature} className={`comp-row ${i % 2 === 0 ? "comp-row-even" : ""}`}>
              <div className="comp-cell comp-cell-feature">{r.feature}</div>
              <div className="comp-cell comp-cell-basic">
                <span className={r.basic.startsWith("✗") ? "comp-no" : "comp-partial"}>{r.basic}</span>
              </div>
              <div className="comp-cell comp-cell-smart">
                <span className="comp-yes">{r.smart}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ══ Workflow Section ══ */
function WorkflowSection() {
  const steps = [
    { icon: "📨", title: "دخول العميل", desc: "واتساب، موقع، إيميل، سوشيال" },
    { icon: "🧠", title: "فهم النية", desc: "تحليل فوري لما يريده العميل" },
    { icon: "📋", title: "جمع البيانات", desc: "أسئلة ذكية بدون إزعاج" },
    { icon: "✅", title: "التأهيل", desc: "تحديد جدية ومناسبة العميل" },
    { icon: "🔥", title: "Lead Scoring", desc: "Hot / Warm / Cold تلقائياً" },
    { icon: "🛤️", title: "التوجيه الذكي", desc: "المسار المناسب لكل عميل" },
    { icon: "🔄", title: "المتابعة", desc: "تسلسل متابعة تلقائي منظّم" },
    { icon: "🤝", title: "إغلاق الصفقة", desc: "حجز، دفع، أو تحويل لمندوب" },
  ];

  return (
    <section id="workflow" className="workflow-section">
      <div className="section-header">
        <span className="section-badge badge-blue">كيف يعمل؟</span>
        <h2 className="section-title">رحلة العميل من أول رسالة إلى الإغلاق</h2>
        <p className="section-sub">8 مراحل ذكية تعمل تلقائياً — بدون تدخل يدوي</p>
      </div>

      <div className="workflow-grid">
        {steps.map((s, i) => (
          <div key={s.title} className="workflow-step">
            <div className="step-number">{i + 1}</div>
            <div className="step-icon">{s.icon}</div>
            <div className="step-title">{s.title}</div>
            <div className="step-desc">{s.desc}</div>
            {i < steps.length - 1 && <div className="step-arrow">↓</div>}
          </div>
        ))}
      </div>
    </section>
  );
}

/* ══ Features Deep Dive ══ */
function FeaturesSection() {
  const features = [
    {
      icon: "🎯",
      badge: "تأهيل",
      title: "تأهيل ذكي للعملاء",
      desc: "النظام يسأل الأسئلة الصحيحة ويجمع البيانات الضرورية فقط — بدون إزعاج العميل أو إهدار وقت فريقك.",
    },
    {
      icon: "🔥",
      badge: "تصنيف",
      title: "Lead Scoring تلقائي",
      desc: "كل عميل يحصل على درجة من 100 بناءً على الحاجة، الجدية، الميزانية، وصلاحية القرار.",
    },
    {
      icon: "🔄",
      badge: "متابعة",
      title: "متابعة لا تنسى",
      desc: "تسلسل متابعة ذكي: رسالة بعد 6 ساعات، 24 ساعة، 3 أيام — كل واحدة مبنية على حالة العميل.",
    },
    {
      icon: "🗄️",
      badge: "CRM",
      title: "ربط CRM تلقائي",
      desc: "كل محادثة، ملاحظة، ودرجة تصنيف تُحدَّث فوراً في الـ CRM — صفر إدخال يدوي.",
    },
    {
      icon: "👤",
      badge: "تصعيد",
      title: "تحويل ذكي للمندوب",
      desc: "عند العملاء الساخنين أو الاعتراضات المعقدة، يُحوَّل العميل مع ملخص كامل — المندوب يدخل وهو فاهم.",
    },
    {
      icon: "📊",
      badge: "تحليلات",
      title: "Dashboard وتقارير",
      desc: "نسبة التحويل، أكثر اعتراض، أفضل قناة، وقت الإغلاق — كل شيء في لوحة واضحة.",
    },
  ];

  return (
    <section id="features" className="section">
      <div className="section-header">
        <span className="section-badge badge-green">المزايا</span>
        <h2 className="section-title">نظام تشغيل مبيعات متكامل</h2>
        <p className="section-sub">كل مرحلة من رحلة العميل مُؤتمتة ومُحسَّنة بالذكاء الاصطناعي</p>
      </div>

      <div className="features-grid">
        {features.map((f) => (
          <div key={f.title} className="feature-card">
            <div className="feature-top">
              <span className="feature-icon">{f.icon}</span>
              <span className="feature-badge">{f.badge}</span>
            </div>
            <div className="feature-title">{f.title}</div>
            <div className="feature-desc">{f.desc}</div>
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
  const plans = services.slice(0, 3).map((s, i) => ({
    name: s.name,
    price: s.price.trim() || "تواصل معنا",
    desc: s.description ?? "",
    featured: i === 1,
    features: [] as string[],
  }));

  if (plans.length === 0) return null;

  return (
    <section id="pricing" className="section">
      <div className="section-header">
        <span className="section-badge badge-blue">الباقات</span>
        <h2 className="section-title">اختر الباقة المناسبة</h2>
        <p className="section-sub">جميع الباقات تشمل الإعداد والدعم الفني</p>
      </div>

      <div className="pricing-grid">
        {plans.map((p) => (
          <div key={p.name} className={`pricing-card ${p.featured ? "pricing-featured" : ""}`}>
            {p.featured && <div className="featured-tag">⭐ الأكثر طلباً</div>}
            <div className="plan-name">{p.name}</div>
            <div className="plan-price">{p.price}</div>
            <p className="plan-desc">{p.desc}</p>
            {p.features.length > 0 && (
              <ul className="plan-features">
                {p.features.map((f: string) => (
                  <li key={f} className="plan-feature-item">
                    <span className="check-icon">✓</span>
                    {f}
                  </li>
                ))}
              </ul>
            )}
            <button
              className={p.featured ? "btn-plan-primary" : "btn-plan-outline"}
              onClick={onChatOpen}
            >
              {p.featured ? "جرّب المساعد الذكي ←" : "ابدأ المحادثة"}
            </button>
          </div>
        ))}
      </div>

      <div className="pricing-note">
        <span>🔒 إعداد كامل مشمول</span>
        <span>·</span>
        <span>⚡ تشغيل خلال 48 ساعة</span>
        <span>·</span>
        <span>🛠️ دعم فني مستمر</span>
      </div>
    </section>
  );
}

/* ══ CTA Banner ══ */
function CtaBanner({ onChatOpen, companyName }: { onChatOpen: () => void; companyName: string }) {
  return (
    <section className="cta-banner">
      <div className="cta-inner">
        <div className="cta-badge">بدون تسجيل · ابدأ الآن</div>
        <h2 className="cta-title">جرّب مساعد {companyName} الذكي</h2>
        <p className="cta-sub">افتح المحادثة وشاهد كيف يتعامل النظام مع عميل حقيقي.</p>
        <button className="btn-cta-white" onClick={onChatOpen}>
          💬 جرّب المساعد الذكي الآن
        </button>
      </div>
    </section>
  );
}

/* ══ Footer ══ */
function Footer({ companyProfile }: { companyProfile: CompanyProfile }) {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand-col">
          <div className="footer-brand">
            <div className="footer-icon">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                <path d="M9 12l2 2 4-4" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <span className="footer-name">{companyProfile.name}</span>
          </div>
          <p className="footer-tagline">نظام مبيعات ذكي يعمل على مدار الساعة</p>
        </div>

        <div className="footer-info-col">
          {companyProfile.location && (
            <div className="footer-info-item">📍 {companyProfile.location}</div>
          )}
          {companyProfile.workingHours && (
            <div className="footer-info-item">🕐 {companyProfile.workingHours}</div>
          )}
        </div>
      </div>

      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} {companyProfile.name} — جميع الحقوق محفوظة</span>
      </div>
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
        --blue:       #2563eb;
        --blue-dark:  #1d4ed8;
        --blue-dim:   #eff6ff;
        --blue-glow:  rgba(37,99,235,0.18);
        --violet:     #7c3aed;
        --violet-dim: #f5f3ff;
        --green:      #16a34a;
        --green-dim:  #f0fdf4;
        --red-dim:    #fff1f1;
        --text-1:     #0d1117;
        --text-2:     #3d4451;
        --text-3:     #7c8494;
        --border:     #e4e7ed;
        --surface:    #ffffff;
        --bg:         #f4f6fa;
        --success:    #10b981;
        --r:          14px;
      }
      html { scroll-behavior: smooth; }
      body {
        background: var(--bg);
        color: var(--text-2);
        font-family: 'Cairo', system-ui, sans-serif;
        font-size: 15px;
        line-height: 1.7;
        overflow-x: hidden;
      }

      /* ── Navbar ── */
      .navbar { position: sticky; top: 0; z-index: 100; background: transparent; transition: background 200ms, backdrop-filter 200ms, box-shadow 200ms; }
      .navbar-scrolled { background: rgba(255,255,255,0.92); backdrop-filter: blur(20px); box-shadow: 0 1px 0 var(--border); }
      .nav-inner { max-width: 1100px; margin: 0 auto; padding: 14px 24px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
      .nav-brand { display: flex; align-items: center; gap: 10px; }
      .brand-icon { width: 34px; height: 34px; border-radius: 9px; background: var(--blue); display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px var(--blue-glow); flex-shrink: 0; }
      .brand-name { font-size: 14px; font-weight: 800; color: var(--text-1); line-height: 1.2; }
      .brand-tagline { font-size: 10px; color: var(--text-3); font-weight: 500; letter-spacing: 0.02em; }
      .nav-links { display: flex; gap: 2px; align-items: center; }
      .nav-link { padding: 6px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--text-2); text-decoration: none; transition: color 130ms, background 130ms; }
      .nav-link:hover { color: var(--blue); background: var(--blue-dim); }

      /* ── Hero ── */
      .hero-section { background: linear-gradient(155deg, #eef3ff 0%, #f4f6fa 45%, #edfaf5 100%); padding: 96px 24px 104px; text-align: center; position: relative; overflow: hidden; }
      .hero-blob { position: absolute; border-radius: 50%; pointer-events: none; filter: blur(70px); opacity: 0.5; }
      .hero-blob-1 { width: 500px; height: 500px; top: -150px; right: -100px; background: radial-gradient(circle, rgba(37,99,235,0.14) 0%, transparent 70%); }
      .hero-blob-2 { width: 350px; height: 350px; bottom: -100px; left: -80px; background: radial-gradient(circle, rgba(124,58,237,0.1) 0%, transparent 70%); }
      .hero-content { max-width: 740px; margin: 0 auto; position: relative; }
      .hero-badge { display: inline-flex; align-items: center; gap: 7px; background: #fff; border: 1px solid #bfdbfe; border-radius: 20px; padding: 5px 16px; font-size: 12px; font-weight: 700; color: var(--blue); margin-bottom: 24px; box-shadow: 0 2px 10px var(--blue-glow); animation: floatBadge 4s ease-in-out infinite; letter-spacing: 0.02em; }
      .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); flex-shrink: 0; animation: pulseDot 2s ease-in-out infinite; }
      .hero-h1 { font-size: clamp(30px, 5.5vw, 54px); font-weight: 900; color: var(--text-1); line-height: 1.18; letter-spacing: -0.03em; margin-bottom: 20px; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.1s both; }
      .hero-accent { color: var(--blue); display: block; }
      .hero-sub { font-size: clamp(14px, 2vw, 16.5px); color: var(--text-3); max-width: 560px; margin: 0 auto 28px; line-height: 1.85; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.18s both; }
      .hero-pills { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-bottom: 30px; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.22s both; }
      .hero-pill { background: #fff; border: 1px solid var(--border); border-radius: 20px; padding: 4px 12px; font-size: 12px; font-weight: 600; color: var(--text-2); box-shadow: 0 1px 4px rgba(0,0,0,0.05); }
      .hero-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-bottom: 36px; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.26s both; }
      .btn-hero-primary { background: var(--blue); color: #fff; border: none; border-radius: 12px; padding: 14px 32px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; box-shadow: 0 6px 20px var(--blue-glow); transition: background 130ms, transform 100ms, box-shadow 130ms; }
      .btn-hero-primary:hover { background: var(--blue-dark); transform: translateY(-2px); box-shadow: 0 10px 28px var(--blue-glow); }
      .btn-hero-outline { background: transparent; color: var(--blue); border: 2px solid rgba(37,99,235,0.35); border-radius: 12px; padding: 14px 28px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; text-decoration: none; display: inline-flex; align-items: center; transition: background 130ms, border-color 130ms, transform 100ms; }
      .btn-hero-outline:hover { background: var(--blue-dim); border-color: var(--blue); transform: translateY(-2px); }
      .hero-trust { display: flex; gap: 28px; justify-content: center; flex-wrap: wrap; animation: fadeUp 0.6s cubic-bezier(0.16,1,0.3,1) 0.34s both; }
      .trust-item { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-3); font-weight: 600; }

      /* ── Trust Bar ── */
      .trust-bar { background: var(--text-1); padding: 28px 24px; }
      .trust-bar-inner { max-width: 800px; margin: 0 auto; display: flex; align-items: center; justify-content: space-around; gap: 24px; flex-wrap: wrap; }
      .trust-stat { text-align: center; }
      .trust-num { font-size: clamp(22px, 3vw, 32px); font-weight: 900; color: #fff; letter-spacing: -0.03em; line-height: 1; margin-bottom: 4px; }
      .trust-label { font-size: 12px; color: rgba(255,255,255,0.5); font-weight: 500; }

      /* ── Sections ── */
      .section { padding: 80px 24px; max-width: 1100px; margin: 0 auto; }
      .section-header { text-align: center; margin-bottom: 52px; }
      .section-badge { display: inline-block; border-radius: 20px; padding: 4px 14px; font-size: 11.5px; font-weight: 700; margin-bottom: 14px; letter-spacing: 0.05em; text-transform: uppercase; }
      .badge-red    { background: #fef2f2; color: #b91c1c; border: 1px solid #fecaca; }
      .badge-green  { background: var(--green-dim); color: #15803d; border: 1px solid #bbf7d0; }
      .badge-blue   { background: var(--blue-dim); color: var(--blue); border: 1px solid #bfdbfe; }
      .badge-violet { background: var(--violet-dim); color: var(--violet); border: 1px solid #ddd6fe; }
      .section-title { font-size: clamp(22px, 3.5vw, 36px); font-weight: 900; color: var(--text-1); letter-spacing: -0.025em; margin-bottom: 12px; line-height: 1.2; }
      .section-sub { font-size: 15px; color: var(--text-3); max-width: 500px; margin: 0 auto; line-height: 1.7; }

      /* ── Comparison Table ── */
      .comparison-table-wrap { overflow-x: auto; }
      .comparison-table { max-width: 780px; margin: 0 auto; border-radius: 16px; overflow: hidden; border: 1.5px solid var(--border); box-shadow: 0 4px 24px rgba(0,0,0,0.06); }
      .comp-header-row { display: grid; grid-template-columns: 1fr 1fr 1fr; background: var(--text-1); padding: 14px 20px; }
      .comp-row { display: grid; grid-template-columns: 1fr 1fr 1fr; padding: 13px 20px; border-top: 1px solid var(--border); transition: background 120ms; }
      .comp-row:hover { background: #fafbfc; }
      .comp-row-even { background: #fafbfd; }
      .comp-row-even:hover { background: #f1f4f9; }
      .comp-cell { display: flex; align-items: center; font-size: 13.5px; }
      .comp-cell-feature { font-weight: 600; color: var(--text-1); }
      .comp-cell-basic { justify-content: center; color: var(--text-3); }
      .comp-cell-smart { justify-content: center; }
      .comp-col-label { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; padding: 4px 12px; border-radius: 20px; }
      .comp-col-basic { color: rgba(255,255,255,0.5); }
      .comp-col-smart { background: rgba(37,99,235,0.2); color: #93c5fd; }
      .comp-no { color: #f87171; font-size: 13px; font-weight: 600; }
      .comp-partial { color: var(--text-3); font-size: 13px; font-weight: 500; }
      .comp-yes { color: #16a34a; font-size: 13px; font-weight: 600; }

      /* ── Workflow ── */
      .workflow-section { background: linear-gradient(155deg, var(--blue-dim) 0%, #f4f6fa 100%); padding: 80px 24px; }
      .workflow-section .section-header { max-width: 1100px; margin-left: auto; margin-right: auto; }
      .workflow-grid { max-width: 1100px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0; position: relative; }
      .workflow-step { background: #fff; border: 1.5px solid var(--border); border-radius: 16px; padding: 24px 18px; text-align: center; position: relative; margin: 6px; transition: border-color 150ms, box-shadow 150ms, transform 150ms; }
      .workflow-step:hover { border-color: var(--blue); box-shadow: 0 6px 24px var(--blue-glow); transform: translateY(-3px); }
      .step-number { position: absolute; top: -10px; right: 16px; width: 22px; height: 22px; background: var(--blue); color: #fff; border-radius: 50%; font-size: 10px; font-weight: 800; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px var(--blue-glow); }
      .step-icon { font-size: 28px; margin-bottom: 10px; }
      .step-title { font-size: 13px; font-weight: 800; color: var(--text-1); margin-bottom: 6px; }
      .step-desc { font-size: 11.5px; color: var(--text-3); line-height: 1.55; }
      .step-arrow { display: none; }

      /* ── Features ── */
      .features-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; }
      .feature-card { background: #fff; border: 1.5px solid var(--border); border-radius: 16px; padding: 24px; transition: border-color 150ms, box-shadow 150ms, transform 150ms; }
      .feature-card:hover { border-color: var(--blue); box-shadow: 0 6px 24px var(--blue-glow); transform: translateY(-3px); }
      .feature-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
      .feature-icon { font-size: 26px; }
      .feature-badge { background: var(--blue-dim); color: var(--blue); border: 1px solid #bfdbfe; border-radius: 20px; padding: 3px 10px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; }
      .feature-title { font-size: 15px; font-weight: 800; color: var(--text-1); margin-bottom: 8px; }
      .feature-desc { font-size: 13px; color: var(--text-3); line-height: 1.65; }

      /* ── Pricing ── */
      .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; max-width: 820px; margin: 0 auto 24px; align-items: start; }
      .pricing-card { background: var(--surface); border: 1.5px solid var(--border); border-radius: 20px; padding: 30px 24px; position: relative; overflow: hidden; transition: border-color 160ms, box-shadow 160ms, transform 160ms; }
      .pricing-card:hover { border-color: var(--blue); box-shadow: 0 8px 28px var(--blue-glow); transform: translateY(-4px); }
      .pricing-featured { border-color: var(--blue); box-shadow: 0 4px 20px var(--blue-glow); }
      .featured-tag { position: absolute; top: 0; left: 0; right: 0; background: var(--blue); color: #fff; text-align: center; font-size: 11.5px; font-weight: 700; padding: 6px; letter-spacing: 0.04em; }
      .plan-name  { font-size: 12px; font-weight: 700; color: var(--text-3); margin-bottom: 6px; margin-top: 28px; text-transform: uppercase; letter-spacing: 0.06em; }
      .plan-price { font-size: 36px; font-weight: 900; color: var(--text-1); letter-spacing: -0.04em; margin-bottom: 8px; }
      .plan-desc  { font-size: 13px; color: var(--text-3); line-height: 1.6; margin-bottom: 20px; }
      .plan-features { list-style: none; margin-bottom: 22px; display: flex; flex-direction: column; gap: 8px; }
      .plan-feature-item { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--text-2); line-height: 1.5; }
      .check-icon { color: var(--green); font-weight: 700; flex-shrink: 0; margin-top: 1px; }
      .btn-plan-primary { width: 100%; background: var(--blue); color: #fff; border: none; border-radius: 10px; padding: 12px; font-size: 14px; font-weight: 700; cursor: pointer; font-family: inherit; transition: background 130ms, transform 100ms; }
      .btn-plan-primary:hover { background: var(--blue-dark); transform: translateY(-1px); }
      .btn-plan-outline { width: 100%; background: transparent; color: var(--blue); border: 2px solid rgba(37,99,235,0.3); border-radius: 10px; padding: 12px; font-size: 14px; font-weight: 700; cursor: pointer; font-family: inherit; transition: background 130ms, border-color 130ms; }
      .btn-plan-outline:hover { background: var(--blue-dim); border-color: var(--blue); }
      .pricing-note { display: flex; align-items: center; justify-content: center; gap: 16px; flex-wrap: wrap; font-size: 13px; color: var(--text-3); font-weight: 600; }

      /* ── CTA Banner ── */
      .cta-banner { background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 60%, #1d4ed8 100%); padding: 80px 24px; text-align: center; }
      .cta-inner { max-width: 600px; margin: 0 auto; }
      .cta-badge { display: inline-block; background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.25); border-radius: 20px; padding: 4px 14px; font-size: 11.5px; font-weight: 700; color: rgba(255,255,255,0.85); margin-bottom: 18px; letter-spacing: 0.05em; }
      .cta-title { font-size: clamp(22px, 3vw, 34px); font-weight: 900; color: #fff; letter-spacing: -0.025em; margin-bottom: 14px; line-height: 1.2; }
      .cta-sub   { font-size: 15px; color: rgba(255,255,255,0.68); margin-bottom: 32px; line-height: 1.75; }
      .btn-cta-white { background: #fff; color: var(--blue); border: none; border-radius: 12px; padding: 15px 38px; font-size: 15px; font-weight: 800; cursor: pointer; font-family: inherit; box-shadow: 0 8px 24px rgba(0,0,0,0.18); transition: transform 130ms, box-shadow 130ms; }
      .btn-cta-white:hover { transform: translateY(-2px); box-shadow: 0 14px 36px rgba(0,0,0,0.22); }

      /* ── Footer ── */
      .footer { background: var(--text-1); padding: 40px 24px 24px; }
      .footer-inner { max-width: 900px; margin: 0 auto; display: flex; align-items: flex-start; justify-content: space-between; gap: 32px; flex-wrap: wrap; padding-bottom: 28px; border-bottom: 1px solid rgba(255,255,255,0.08); }
      .footer-brand-col {}
      .footer-brand { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
      .footer-icon { width: 28px; height: 28px; border-radius: 7px; background: var(--blue); display: flex; align-items: center; justify-content: center; }
      .footer-name { color: #fff; font-weight: 800; font-size: 14px; }
      .footer-tagline { font-size: 12px; color: rgba(255,255,255,0.35); line-height: 1.5; }
      .footer-info-col { display: flex; flex-direction: column; gap: 6px; }
      .footer-info-item { font-size: 13px; color: rgba(255,255,255,0.45); }
      .footer-bottom { max-width: 900px; margin: 20px auto 0; text-align: center; font-size: 12px; color: rgba(255,255,255,0.25); }

      /* ══ CHAT WIDGET ══ */
      .chat-widget { position: fixed; bottom: 24px; left: 24px; z-index: 9999; }

      /* Intro Bubble */
      .intro-bubble {
        position: absolute;
        bottom: 78px;
        left: 0;
        background: #fff;
        border: 1px solid var(--border);
        border-radius: 14px 14px 4px 14px;
        padding: 10px 36px 10px 14px;
        font-size: 13px;
        font-weight: 600;
        color: var(--text-1);
        white-space: nowrap;
        box-shadow: 0 8px 24px rgba(0,0,0,0.1);
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
        animation: introSlide 0.4s cubic-bezier(0.34,1.56,0.64,1) both;
      }
      .intro-bubble-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); animation: pulseDot 2s ease-in-out infinite; flex-shrink: 0; }
      .intro-bubble-close {
        position: absolute;
        top: 6px;
        left: 8px;
        background: none;
        border: none;
        font-size: 16px;
        color: var(--text-3);
        cursor: pointer;
        line-height: 1;
        padding: 0 2px;
      }
      .intro-bubble-close:hover { color: var(--text-1); }

      /* FAB */
      .chat-fab {
        width: 62px; height: 62px; border-radius: 50%;
        background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
        color: #fff; border: none; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 6px 24px rgba(37,99,235,0.35), 0 2px 8px rgba(0,0,0,0.14);
        transition: transform 220ms cubic-bezier(0.34,1.56,0.64,1), box-shadow 220ms;
        position: relative; font-family: inherit; outline: none;
      }
      .chat-fab:hover { transform: scale(1.1); box-shadow: 0 12px 36px rgba(37,99,235,0.45); }
      .chat-fab:active { transform: scale(0.95); }
      .fab-icon-chat, .fab-icon-close { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; transition: opacity 200ms, transform 200ms; }
      .chat-fab .fab-icon-close { opacity: 0; transform: rotate(-90deg) scale(0.7); }
      .chat-fab .fab-icon-chat  { opacity: 1; transform: rotate(0deg) scale(1); }
      .chat-fab.fab-open .fab-icon-chat  { opacity: 0; transform: rotate(90deg) scale(0.7); }
      .chat-fab.fab-open .fab-icon-close { opacity: 1; transform: rotate(0deg) scale(1); }
      .fab-badge {
        position: absolute; top: 0; right: 0;
        width: 19px; height: 19px; border-radius: 50%;
        background: #ef4444; border: 2.5px solid #fff;
        font-size: 9px; color: #fff; font-weight: 800;
        display: flex; align-items: center; justify-content: center;
        animation: badgePop 0.4s cubic-bezier(0.34,1.56,0.64,1) both;
      }
      .fab-ring {
        position: absolute; inset: -5px; border-radius: 50%;
        border: 2px solid rgba(37,99,235,0.35);
        animation: ringPulse 2.8s ease-in-out infinite;
      }

      /* Chat Panel */
      .chat-panel {
        position: fixed;
        bottom: 100px; left: 24px;
        width: min(460px, calc(100vw - 32px));
        height: min(640px, calc(100vh - 130px));
        background: #fff; border-radius: 24px;
        border: 1px solid var(--border);
        box-shadow: 0 32px 80px rgba(0,0,0,0.16), 0 8px 24px rgba(0,0,0,0.08);
        display: flex; flex-direction: column; overflow: hidden;
        transform-origin: bottom left;
        transition: opacity 320ms cubic-bezier(0.16,1,0.3,1), transform 320ms cubic-bezier(0.16,1,0.3,1), visibility 320ms;
      }
      .panel-open   { opacity: 1; transform: scale(1) translateY(0); pointer-events: all; visibility: visible; }
      .panel-closed { opacity: 0; transform: scale(0.86) translateY(28px); pointer-events: none; visibility: hidden; }

      .panel-header { display: flex; align-items: center; gap: 11px; padding: 16px 18px; background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%); flex-shrink: 0; }
      .panel-avatar { width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.15); display: flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1.5px solid rgba(255,255,255,0.2); }
      .panel-header-info { flex: 1; }
      .panel-name   { display: block; font-size: 14px; font-weight: 700; color: #fff; }
      .panel-status { display: flex; align-items: center; gap: 5px; font-size: 11px; color: rgba(255,255,255,0.7); }
      .status-dot   { width: 6px; height: 6px; border-radius: 50%; background: #4ade80; animation: pulseDot 2s ease-in-out infinite; flex-shrink: 0; }
      .panel-close  { background: rgba(255,255,255,0.12); border: none; border-radius: 8px; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; cursor: pointer; color: #fff; transition: background 130ms; flex-shrink: 0; }
      .panel-close:hover { background: rgba(255,255,255,0.22); }

      .panel-messages { flex: 1; overflow-y: auto; padding: 16px 14px; display: flex; flex-direction: column; gap: 12px; background: #f8fafc; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
      .msg-row      { display: flex; gap: 8px; align-items: flex-end; }
      .msg-row-ai   { justify-content: flex-start; }
      .msg-row-user { justify-content: flex-end; }
      .msg-ai-avatar { width: 28px; height: 28px; border-radius: 50%; background: var(--blue); flex-shrink: 0; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px var(--blue-glow); }
      .msg-col { display: flex; flex-direction: column; gap: 8px; max-width: 80%; }
      .msg-bubble { padding: 10px 13px; font-size: 13.5px; line-height: 1.65; position: relative; animation: msgPop 0.25s cubic-bezier(0.34,1.56,0.64,1) both; }
      .bubble-ai   { background: #fff; border: 1px solid var(--border); border-radius: 16px 16px 16px 4px; color: var(--text-1); box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
      .bubble-user { background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); border-radius: 16px 16px 4px 16px; color: #fff; box-shadow: 0 4px 12px var(--blue-glow); }
      .bubble-human { background: linear-gradient(135deg, #7c3aed 0%, #6d28d9 100%); border-radius: 16px 16px 16px 4px; color: #fff; box-shadow: 0 4px 12px rgba(124,58,237,0.28); }
      .msg-time { display: block; font-size: 9.5px; margin-top: 5px; opacity: 0.5; }

      /* Quick Starter Cards */
      .starters-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .starter-card {
        background: #fff; border: 1.5px solid var(--border);
        border-radius: 10px; padding: 9px 10px;
        cursor: pointer; font-family: inherit;
        display: flex; align-items: center; gap: 7px;
        transition: border-color 130ms, background 130ms, transform 100ms;
        text-align: right;
      }
      .starter-card:hover { border-color: var(--blue); background: var(--blue-dim); transform: translateY(-1px); }
      .starter-emoji { font-size: 16px; flex-shrink: 0; }
      .starter-text { font-size: 11.5px; font-weight: 600; color: var(--text-2); line-height: 1.4; }

      .typing-bubble { display: flex; align-items: center; gap: 4px; padding: 11px 15px; background: #fff; border: 1px solid var(--border); border-radius: 16px 16px 16px 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); animation: typingDot 1.2s ease-in-out infinite; }
      .dot:nth-child(2) { animation-delay: 0.2s; }
      .dot:nth-child(3) { animation-delay: 0.4s; }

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
      @keyframes ringPulse { 0% { transform: scale(1); opacity: 0.6; } 70% { transform: scale(1.4); opacity: 0; } 100% { transform: scale(1.4); opacity: 0; } }
      @keyframes badgePop  { from { transform: scale(0); } to { transform: scale(1); } }
      @keyframes msgPop    { from { opacity: 0; transform: scale(0.92) translateY(6px); } to { opacity: 1; transform: scale(1) translateY(0); } }
      @keyframes typingDot { 0%, 60%, 100% { transform: translateY(0); opacity: 0.4; } 30% { transform: translateY(-5px); opacity: 1; } }
      @keyframes introSlide{ from { opacity: 0; transform: translateY(12px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }

      /* ── Mobile ── */
      @media (max-width: 640px) {
        .nav-links { display: none; }
        .hero-pills { gap: 6px; }
        .hero-pill { font-size: 11px; padding: 3px 10px; }
        .trust-bar-inner { gap: 16px; }
        .comp-cell { font-size: 12px; }
        .features-grid { grid-template-columns: 1fr; }
        .workflow-grid { grid-template-columns: repeat(2, 1fr); }
        .chat-widget { bottom: 16px; left: 0; right: 0; display: flex; justify-content: center; }
        .chat-fab { width: 58px; height: 58px; position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); }
        .chat-fab:hover { transform: translateX(-50%) scale(1.08); }
        .intro-bubble { left: 50%; transform: translateX(-50%); bottom: 82px; }
        .chat-panel {
          position: fixed;
          left: 8px; right: 8px;
          width: calc(100vw - 16px);
          bottom: 88px;
          height: calc(100vh - 112px);
          border-radius: 20px;
        }
        .starters-grid { grid-template-columns: 1fr; }
        .footer-inner { flex-direction: column; gap: 20px; }
      }
    `}</style>
  );
}
