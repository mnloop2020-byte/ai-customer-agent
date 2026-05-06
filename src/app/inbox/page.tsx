import Link from "next/link";
import { Bot, FileText, MessageSquareText, UserRound } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { ConversationActionButton, DeleteConversationButton, InboxReplyForm } from "@/components/inbox-controls";
import { PageHeader } from "@/components/page-header";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { channelLabel, statusLabel, uiLabel } from "@/lib/ui-labels";
import { InboxRefresh } from "./inbox-refresh";

export const revalidate = 0;
type InboxPageProps = { searchParams?: Promise<{ conversationId?: string }> };

export default async function InboxPage({ searchParams }: InboxPageProps) {
  const user = await getCurrentUser();
  const params = await searchParams;
  const selectedId = params?.conversationId;

  const conversations = user
    ? await prisma.conversation.findMany({
        where: { companyId: user.companyId },
        include: {
          lead: true,
          messages: { orderBy: { createdAt: "asc" } },
          aiRuns: { orderBy: { createdAt: "desc" }, take: 1 },
        },
        orderBy: { updatedAt: "desc" },
        take: 50,
      })
    : [];

  const active = conversations.find((c) => c.id === selectedId) ?? conversations[0];
  const latestRun = active?.aiRuns[0];

  return (
   <AppShell>
      <InboxRefresh />
      <PageHeader
        eyebrow="محادثات العملاء"
        title="المحادثات"
        actions={
          active ? (
            <>
              <ConversationActionButton action="escalate" conversationId={active.id} />
              <ConversationActionButton action="close" conversationId={active.id} />
              <ConversationActionButton action="reopen_ai" conversationId={active.id} />
              <DeleteConversationButton conversationId={active.id} />
            </>
          ) : null
        }
      />

      {!active ? (
        <EmptyInbox />
      ) : (
        <div style={{
          display: "grid",
          gridTemplateColumns: "300px 1fr 260px",
          gap: 12,
          height: "calc(100vh - 140px)",
          minHeight: 580,
        }} className="inbox-grid">
          {/* ── Sidebar: conversation list ── */}
          <aside style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          }}>
            {/* Header */}
            <div style={{
              padding: "14px 16px",
              borderBottom: "1px solid var(--border)",
              background: "var(--bg-3)",
            }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>
                قائمة المحادثات
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 2 }}>
                {conversations.length} محادثة
              </div>
            </div>

            {/* List */}
            <div style={{ flex: 1, overflowY: "auto" }}>
              {conversations.map((conv) => {
                const isActive = conv.id === active.id;
                const last = conv.messages.at(-1);
                const status = conv.status;
                return (
                  <Link
                    key={conv.id}
                    href={`/inbox?conversationId=${conv.id}`}
                    style={{
                      display: "block",
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--border)",
                      background: isActive ? "var(--accent-dim)" : "var(--surface)",
                      borderRight: isActive ? "3px solid var(--accent)" : "3px solid transparent",
                      textDecoration: "none",
                      transition: "background 120ms",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 4 }}>
                      <div style={{
                        fontSize: 13, fontWeight: 600,
                        color: isActive ? "var(--accent)" : "var(--text-1)",
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      }}>
                        {conv.lead.fullName ?? conv.lead.companyName ?? "زائر"}
                      </div>
                      <span style={{ fontSize: 10.5, color: "var(--text-3)", flexShrink: 0 }}>
                        {formatShortDate(conv.updatedAt)}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 5 }}>
                      <StatusDot status={status} />
                      <span style={{ fontSize: 11, color: "var(--text-3)" }}>
                        {conversationStatus(status)}
                      </span>
                    </div>
                    <p style={{
                      fontSize: 12, color: "var(--text-3)", lineHeight: 1.5,
                      overflow: "hidden", display: "-webkit-box",
                      WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
                    }}>
                      {last?.body ?? "لا توجد رسائل"}
                    </p>
                  </Link>
                );
              })}
            </div>
          </aside>

          {/* ── Main chat area ── */}
          <section style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          }}>
            {/* Chat header */}
            <div style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              background: "var(--surface)",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{
                  width: 36, height: 36, borderRadius: "50%",
                  background: "var(--accent-dim)",
                  border: "1.5px solid #bfdbfe",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  flexShrink: 0,
                }}>
                  <UserRound size={16} style={{ color: "var(--accent)" }} />
                </div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)" }}>
                    {active.lead.fullName ?? active.lead.companyName ?? "زائر محادثة الموقع"}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-3)", display: "flex", alignItems: "center", gap: 5, marginTop: 1 }}>
                    <StatusDot status={active.status} />
                    {channelLabel(active.channel)} · {conversationStatus(active.status)}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <ConversationActionButton action="escalate" conversationId={active.id} />
                <Link
                  href="/chat"
                  className="btn-secondary"
                  style={{
                    display: "inline-flex", alignItems: "center", gap: 6,
                    height: 36, padding: "0 14px",
                    borderRadius: 8, fontSize: 13, fontWeight: 500,
                    textDecoration: "none",
                  }}
                >
                  <Bot size={14} />
                  تجربة رد المساعد
                </Link>
                <ConversationActionButton action="close" conversationId={active.id} />
                <ConversationActionButton action="reopen_ai" conversationId={active.id} />
                <DeleteConversationButton conversationId={active.id} />
              </div>
            </div>

            {/* Messages */}
            <div style={{
              flex: 1,
              overflowY: "auto",
              padding: "20px 18px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              background: "var(--bg)",
            }}>
              {active.messages.map((msg) => {
                const fromCustomer = msg.sender === "CUSTOMER";
                return (
                  <div
                    key={msg.id}
                    style={{
                      display: "flex",
                      gap: 8,
                      justifyContent: fromCustomer ? "flex-end" : "flex-start",
                      alignItems: "flex-end",
                    }}
                  >
                    {!fromCustomer && <MsgAvatar sender={msg.sender} />}
                    <div style={{
                      maxWidth: "72%",
                      background: fromCustomer ? "var(--accent)" : "var(--surface)",
                      color: fromCustomer ? "#fff" : "var(--text-1)",
                      border: fromCustomer ? "none" : "1px solid var(--border)",
                      borderRadius: fromCustomer ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                      padding: "10px 14px",
                      fontSize: 13.5,
                      lineHeight: 1.6,
                      boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
                    }}>
                      <p style={{ margin: 0 }}>{msg.body}</p>
                      <div style={{
                        fontSize: 11,
                        marginTop: 5,
                        color: fromCustomer ? "rgba(255,255,255,0.65)" : "var(--text-3)",
                        textAlign: fromCustomer ? "left" : "right",
                      }}>
                        {senderLabel(msg.sender)} · {formatShortDate(msg.createdAt)}
                      </div>
                    </div>
                    {fromCustomer && <MsgAvatar sender={msg.sender} />}
                  </div>
                );
              })}
            </div>

            {/* Reply input */}
            <div style={{
              padding: "12px 18px",
              borderTop: "1px solid var(--border)",
              background: "var(--surface)",
            }}>
              <InboxReplyForm conversationId={active.id} />
            </div>
          </section>

          {/* ── Right panel: lead info ── */}
          <aside style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            overflowY: "auto",
          }}>
            {/* Lead card */}
            <div style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-lg)",
              overflow: "hidden",
              boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
            }}>
              <div style={{
                padding: "12px 14px",
                borderBottom: "1px solid var(--border)",
                background: "var(--bg-3)",
              }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)" }}>معلومات العميل</div>
              </div>
              <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
                <InfoRow label="الاحتياج" value={uiLabel(active.lead.intent ?? latestRun?.intent ?? "General Inquiry")} />
                <InfoRow label="الحالة" value={statusLabel(active.lead.status)} highlight />
                <InfoRow label="الخدمة" value={active.lead.serviceId ? "خدمة محددة" : "غير محدد"} />
                <InfoRow label="الميزانية" value={active.lead.budget ?? "غير محدد"} />
                <InfoRow label="موعد البدء" value={active.lead.timeline ?? "غير محدد"} />
              </div>
            </div>

            {/* AI analysis card */}
            {latestRun && (
              <div style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-lg)",
                overflow: "hidden",
                boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
              }}>
                <div style={{
                  padding: "12px 14px",
                  borderBottom: "1px solid var(--border)",
                  background: "var(--accent-dim)",
                  display: "flex", alignItems: "center", gap: 7,
                }}>
                  <Bot size={13} style={{ color: "var(--accent)" }} />
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>تحليل المساعد</div>
                </div>
                <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
                  <InfoRow label="الخطوة التالية" value={uiLabel(latestRun.nextAction ?? "متابعة")} />
                  {latestRun.intent && (
                    <InfoRow label="النية" value={uiLabel(latestRun.intent)} />
                  )}
                </div>
              </div>
            )}

            {/* Quick actions */}
            <div style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-lg)",
              padding: "12px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 7,
              boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
            }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-1)", marginBottom: 3 }}>
                إجراءات سريعة
              </div>
              <Link
                href="/deals"
                style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "8px 10px", borderRadius: 8,
                  background: "var(--bg-3)", border: "1px solid var(--border)",
                  fontSize: 12.5, color: "var(--text-2)", fontWeight: 500,
                  textDecoration: "none",
                  transition: "border-color 130ms",
                }}
              >
                <FileText size={13} style={{ color: "var(--text-3)" }} />
                إرسال عرض سعر
              </Link>
              <Link
                href={`/leads`}
                style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "8px 10px", borderRadius: 8,
                  background: "var(--bg-3)", border: "1px solid var(--border)",
                  fontSize: 12.5, color: "var(--text-2)", fontWeight: 500,
                  textDecoration: "none",
                  transition: "border-color 130ms",
                }}
              >
                <UserRound size={13} style={{ color: "var(--text-3)" }} />
                عرض ملف العميل
              </Link>
            </div>
          </aside>
        </div>
      )}

      
      <style>{`
        @media (max-width: 1200px) {
          .inbox-grid {
            grid-template-columns: 260px 1fr !important;
          }
          .inbox-grid > aside:last-child {
            display: none !important;
          }
        }
        @media (max-width: 768px) {
          .inbox-grid {
            grid-template-columns: 1fr !important;
            height: auto !important;
          }
          .inbox-grid > aside:first-child {
            max-height: 220px;
          }
        }
      `}</style>
    </AppShell>
  );
}

/* ── Sub-components ── */

function EmptyInbox() {
  return (
    <div style={{
      background: "var(--surface)",
      border: "1px solid var(--border)",
      borderRadius: "var(--r-lg)",
      display: "flex", flexDirection: "column",
      alignItems: "center", padding: "56px 24px",
      textAlign: "center",
    }}>
      <div style={{
        width: 56, height: 56, borderRadius: 16,
        background: "var(--accent-dim)",
        display: "flex", alignItems: "center", justifyContent: "center",
        marginBottom: 14,
      }}>
        <MessageSquareText size={24} style={{ color: "var(--accent)" }} />
      </div>
      <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>
        لا توجد محادثات بعد
      </h3>
      <p style={{ fontSize: 13, color: "var(--text-3)", marginTop: 6, maxWidth: 360, lineHeight: 1.6 }}>
        جرّب محادثة الموقع أو اربطها بموقعك لتبدأ المحادثات بالظهور هنا.
      </p>
      <Link
        href="/chat"
        className="btn-primary"
        style={{
          display: "inline-flex", alignItems: "center", gap: 6,
          height: 38, padding: "0 20px", borderRadius: 9,
          fontSize: 13.5, marginTop: 18, textDecoration: "none",
        }}
      >
        تجربة محادثة الموقع
      </Link>
    </div>
  );
}

function MsgAvatar({ sender }: { sender: string }) {
  const isAI = sender === "AI" || sender === "SYSTEM";
  const isHuman = sender === "HUMAN";
  return (
    <div style={{
      width: 30, height: 30, borderRadius: "50%", flexShrink: 0,
      background: isAI ? "var(--accent)" : isHuman ? "#7c3aed" : "var(--bg-3)",
      border: `1px solid ${isAI ? "var(--accent)" : isHuman ? "#7c3aed" : "var(--border)"}`,
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      {isAI || isHuman
        ? <Bot size={13} color="#fff" />
        : <UserRound size={13} style={{ color: "var(--text-3)" }} />
      }
    </div>
  );
}

function StatusDot({ status }: { status: string }) {
  const color =
    status === "OPEN" ? "#22c55e" :
    status === "ESCALATED" ? "#f59e0b" :
    status === "CLOSED" ? "#94a3b8" : "#3b82f6";
  return (
    <span style={{
      width: 6, height: 6, borderRadius: "50%",
      background: color, flexShrink: 0, display: "inline-block",
    }} />
  );
}

function InfoRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 600, color: "var(--text-3)", letterSpacing: "0.04em", textTransform: "uppercase", marginBottom: 2 }}>
        {label}
      </div>
      <div style={{
        fontSize: 12.5, fontWeight: 600,
        color: highlight ? "var(--accent)" : "var(--text-1)",
      }}>
        {value}
      </div>
    </div>
  );
}

/* ── Helpers ── */
function conversationStatus(status: string) {
  return ({ OPEN: "نشطة", WAITING_CUSTOMER: "بانتظار العميل", WAITING_AGENT: "بانتظار المندوب", ESCALATED: "محولة لمندوب", CLOSED: "مغلقة" }[status] ?? status);
}

function senderLabel(sender: string) {
  return ({ CUSTOMER: "العميل", AI: "المساعد", HUMAN: "المندوب", SYSTEM: "النظام" }[sender] ?? sender);
}

function formatShortDate(date: Date) {
  return new Intl.DateTimeFormat("ar", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(date);
}
