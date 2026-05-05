import Link from "next/link";
import {
  BookOpenText, CalendarCheck, CheckCircle2,
  MessageSquareText, Plus, Sparkles, Target, Users,
  TrendingUp, Zap, ArrowLeft, Clock,
} from "lucide-react";
import { AppShell }      from "@/components/app-shell";
import { PageHeader }    from "@/components/page-header";
import { getCurrentUser } from "@/lib/auth/session";
import { prisma }        from "@/lib/db";
import { channelLabel, statusLabel, uiLabel } from "@/lib/ui-labels";

export default async function Home() {
  const user = await getCurrentUser();
  const data = user ? await getDashboardData(user.companyId) : null;

  return (
    <AppShell>
      <PageHeader
        eyebrow="مساعد المبيعات الذكي"
        title="حوّل المحادثات إلى عملاء وصفقات تلقائيًا"
        actions={
          <>
            <Link href="/leads" className="btn-secondary inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm">
              <Plus size={15} /> أضف عميل
            </Link>
            <Link href="/chat" className="btn-primary inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm">
              <MessageSquareText size={15} /> جرّب المساعد
            </Link>
          </>
        }
      />

      {/* ── Onboarding ── */}
      <section className="animate-fade-up anim-d1" style={{ marginBottom: 16 }}>
        <div style={{
          background: "linear-gradient(135deg, #eff6ff 0%, #eef2ff 100%)",
          border: "1px solid #bfdbfe",
          borderRadius: "var(--r-lg)",
          padding: "18px 20px",
        }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>ابدأ من هنا</h3>
              <p style={{ fontSize: 13, color: "var(--text-3)", marginTop: 3, margin: 0 }}>
                أكمل هذه الخطوات ليبدأ المساعد في تنظيم المحادثات وتحويلها إلى فرص بيع.
              </p>
            </div>
            <Link href="/settings" className="btn-primary inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium">
              ابدأ الإعداد
            </Link>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
            <StartStep icon={Target}            title="إضافة خدمة"        href="/settings" />
            <StartStep icon={MessageSquareText} title="ربط محادثة الموقع" href="/chat" />
            <StartStep icon={BookOpenText}      title="إضافة مصدر معرفة"  href="/knowledge" />
            <StartStep icon={Sparkles}          title="تجربة المساعد"      href="/chat" />
          </div>
        </div>
      </section>

      {/* ── KPI Row ── */}
      <section
        className="animate-fade-up anim-d2"
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, marginBottom: 16 }}
      >
        <KpiCard
          title="عملاء جدد"
          value={String(data?.newLeadCount ?? 0)}
          icon={Users}
          color="#2563eb"
          trend={data?.newLeadCount ? "+" + data.newLeadCount : "—"}
          sub="هذا الأسبوع"
        />
        <KpiCard
          title="عروض مرسلة"
          value={String(data?.proposalCount ?? 0)}
          icon={CheckCircle2}
          color="#6366f1"
          trend={data?.proposalCount ? "نشط" : "—"}
          sub="قيد المتابعة"
        />
        <KpiCard
          title="صفقات مفتوحة"
          value={String(data?.openDealCount ?? 0)}
          icon={Target}
          color="#f59e0b"
          trend={data?.openDealCount ? "مفتوحة" : "—"}
          sub="في المسار"
        />
        <KpiCard
          title="مواعيد مجدولة"
          value={String(data?.upcomingFollowUpCount ?? 0)}
          icon={CalendarCheck}
          color="#10b981"
          trend={data?.upcomingFollowUpCount ? "قادمة" : "—"}
          sub="متابعات معلقة"
        />
      </section>

      {/* ── Main Grid ── */}
      <div
        className="animate-fade-up anim-d3"
        style={{ display: "grid", gridTemplateColumns: "minmax(0,1.2fr) minmax(0,0.8fr)", gap: 12, marginBottom: 16 }}
      >
        {/* Activity */}
        <div className="app-card" style={{ overflow: "hidden" }}>
          <div style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--border)",
            display: "flex", alignItems: "center", justifyContent: "space-between",
          }}>
            <div>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>آخر نشاط مهم</h3>
              <p style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 2, margin: 0 }}>
                أحدث العملاء التي تحتاج انتباه فريق المبيعات.
              </p>
            </div>
            <Link href="/leads" style={{
              display: "flex", alignItems: "center", gap: 4,
              fontSize: 12, color: "var(--accent)", fontWeight: 600,
              textDecoration: "none",
            }}>
              عرض الكل <ArrowLeft size={12} />
            </Link>
          </div>

          {data?.priorityLeads.length ? (
            <div>
              {data.priorityLeads.map((lead) => (
                <article
                  key={lead.id}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr auto",
                    gap: 12, padding: "12px 18px",
                    borderBottom: "1px solid var(--border)",
                    alignItems: "center",
                    transition: "background 120ms",
                    cursor: "default",
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = "var(--bg-1)"; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ""; }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    {/* Avatar */}
                    <div style={{
                      width: 34, height: 34, borderRadius: 9, flexShrink: 0,
                      background: tempColor(lead.status).bg,
                      border: `1px solid ${tempColor(lead.status).border}`,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 13, fontWeight: 700, color: tempColor(lead.status).color,
                    }}>
                      {(lead.fullName ?? lead.companyName ?? "Z").slice(0, 1).toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{
                        fontSize: 13.5, fontWeight: 600, color: "var(--text-1)",
                        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                      }}>
                        {lead.fullName ?? lead.companyName ?? "زائر محادثة الموقع"}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 1, display: "flex", alignItems: "center", gap: 5 }}>
                        <span>{lead.service?.name ?? uiLabel(lead.intent ?? "General Inquiry")}</span>
                        <span style={{ opacity: 0.4 }}>·</span>
                        <span>{channelLabel(lead.channel)}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
                    <TemperatureBadge status={lead.status} />
                    <span style={{ fontSize: 11, color: "var(--text-3)" }}>{nextAction(lead.status)}</span>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Users size={28} style={{ color: "var(--text-3)" }} />}
              title="لا يوجد نشاط بعد"
              text="ابدأ بتجربة المساعد أو إضافة أول عميل."
              href="/chat"
              action="جرّب المساعد"
            />
          )}
        </div>

        {/* Today tasks */}
        <div className="app-card" style={{ overflow: "hidden" }}>
          <div style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--border)",
            display: "flex", alignItems: "center", justifyContent: "space-between",
          }}>
            <div>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>مهام اليوم</h3>
              <p style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 2, margin: 0 }}>
                متابعات تساعدك على عدم فقدان أي فرصة.
              </p>
            </div>
            <Link href="/bookings" style={{
              display: "flex", alignItems: "center", gap: 4,
              fontSize: 12, color: "var(--accent)", fontWeight: 600,
              textDecoration: "none",
            }}>
              عرض الكل <ArrowLeft size={12} />
            </Link>
          </div>

          {data?.todayTasks.length ? (
            <div>
              {data.todayTasks.map((task) => (
                <article key={task.id} style={{
                  padding: "12px 18px",
                  borderBottom: "1px solid var(--border)",
                  transition: "background 120ms",
                }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-1)" }}>
                        {displayFollowUpKind(task.kind)}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                        {task.lead.fullName ?? task.lead.companyName ?? "زائر محادثة الموقع"}
                      </div>
                    </div>
                    <span style={{
                      background: "#fffbeb", color: "#b45309",
                      border: "1px solid #fde68a",
                      padding: "2px 8px", borderRadius: 5,
                      fontSize: 11, fontWeight: 600, flexShrink: 0,
                    }}>متابعة</span>
                  </div>
                  <p style={{
                    fontSize: 12.5, color: "var(--text-2)", marginTop: 6,
                    lineHeight: 1.55,
                    display: "-webkit-box", WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical", overflow: "hidden",
                  }}>
                    {task.message}
                  </p>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 6 }}>
                    <Clock size={11} style={{ color: "var(--text-3)" }} />
                    <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>{formatDate(task.dueAt)}</span>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<CalendarCheck size={28} style={{ color: "var(--text-3)" }} />}
              title="لا توجد مهام اليوم"
              text="ستظهر المتابعات القادمة هنا تلقائيًا."
              href="/bookings"
              action="إضافة موعد"
            />
          )}
        </div>
      </div>

      {/* ── Value cards ── */}
      <section
        className="animate-fade-up anim-d4"
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}
      >
        <ValueCard
          icon={<Zap size={15} style={{ color: "#f59e0b" }} />}
          iconBg="rgba(245,158,11,0.1)"
          title="وفّر وقت الرد"
          text="المساعد يرد على الأسئلة المتكررة ويجمع معلومات العميل قبل تدخل الفريق."
        />
        <ValueCard
          icon={<TrendingUp size={15} style={{ color: "#6366f1" }} />}
          iconBg="rgba(99,102,241,0.1)"
          title="نظّم المحادثات"
          text="كل محادثة تتحول إلى سجل عميل واضح مع آخر إجراء ومتابعة مناسبة."
        />
        <ValueCard
          icon={<Target size={15} style={{ color: "#10b981" }} />}
          iconBg="rgba(16,185,129,0.1)"
          title="حوّل الاهتمام إلى صفقة"
          text="عند جاهزية العميل، يظهر العرض والمتابعة داخل مسار المبيعات."
        />
      </section>
    </AppShell>
  );
}

/* ── Sub-components ── */

function KpiCard({ title, value, icon: Icon, color, trend, sub }: {
  title: string; value: string; icon: React.ElementType;
  color: string; trend: string; sub: string;
}) {
  return (
    <div className="app-card" style={{ padding: "16px 18px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 500 }}>{title}</span>
        <span style={{
          width: 32, height: 32, borderRadius: 9, flexShrink: 0,
          background: `${color}14`,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <Icon size={15} style={{ color }} />
        </span>
      </div>
      <div style={{
        fontSize: 32, fontWeight: 800, color: "var(--text-1)",
        letterSpacing: "-0.04em", lineHeight: 1, marginBottom: 8,
      }}>
        {value}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span style={{ fontSize: 11.5, color: "var(--text-3)" }}>{sub}</span>
        <span style={{
          fontSize: 11, fontWeight: 600, color,
          background: `${color}12`,
          padding: "2px 7px", borderRadius: 5,
        }}>{trend}</span>
      </div>
    </div>
  );
}

function StartStep({ icon: Icon, title, href }: { icon: React.ElementType; title: string; href: string }) {
  return (
    <Link href={href} style={{
      display: "block",
      background: "#fff", border: "1px solid #bfdbfe",
      borderRadius: 10, padding: "12px 14px",
      transition: "border-color 130ms, box-shadow 130ms, transform 130ms",
      textDecoration: "none",
    }}
    onMouseEnter={e => {
      const el = e.currentTarget as HTMLElement;
      el.style.borderColor = "var(--accent)";
      el.style.boxShadow = "0 4px 12px rgba(37,99,235,0.1)";
      el.style.transform = "translateY(-2px)";
    }}
    onMouseLeave={e => {
      const el = e.currentTarget as HTMLElement;
      el.style.borderColor = "#bfdbfe";
      el.style.boxShadow = "none";
      el.style.transform = "translateY(0)";
    }}
    >
      <Icon size={16} style={{ color: "var(--accent)" }} />
      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-1)", marginTop: 8 }}>{title}</div>
    </Link>
  );
}

function TemperatureBadge({ status }: { status: string }) {
  const cfg = tempColor(status);
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      background: cfg.bg, color: cfg.color,
      border: `1px solid ${cfg.border}`,
      padding: "3px 8px", borderRadius: 20,
      fontSize: 11, fontWeight: 600, whiteSpace: "nowrap",
    }}>
      <span style={{ width: 5, height: 5, borderRadius: "50%", background: cfg.color, flexShrink: 0 }} />
      {cfg.label}
    </span>
  );
}

function tempColor(status: string) {
  if (status === "HOT")  return { bg: "#fef2f2", color: "#dc2626", border: "#fecaca", label: "ساخن 🔥" };
  if (status === "WARM") return { bg: "#fffbeb", color: "#d97706", border: "#fde68a", label: "دافئ ✨" };
  if (status === "COLD") return { bg: "#eff6ff", color: "#2563eb", border: "#bfdbfe", label: "بارد ❄️" };
  return { bg: "var(--bg-3)", color: "var(--text-3)", border: "var(--border)", label: statusLabel(status) };
}

function EmptyState({ icon, title, text, href, action }: {
  icon: React.ReactNode; title: string; text: string; href: string; action: string;
}) {
  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: "center",
      padding: "36px 20px", textAlign: "center",
    }}>
      <div style={{
        width: 52, height: 52, borderRadius: 14,
        background: "var(--bg-3)", border: "1px solid var(--border)",
        display: "flex", alignItems: "center", justifyContent: "center",
        marginBottom: 12,
      }}>
        {icon}
      </div>
      <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>{title}</h3>
      <p style={{ fontSize: 13, color: "var(--text-3)", marginTop: 5, maxWidth: 260, lineHeight: 1.55 }}>{text}</p>
      <Link href={href} className="btn-primary inline-flex h-9 items-center rounded-lg px-4 text-sm" style={{ marginTop: 14 }}>
        {action}
      </Link>
    </div>
  );
}

function ValueCard({ icon, iconBg, title, text }: {
  icon: React.ReactNode; iconBg: string; title: string; text: string;
}) {
  return (
    <div className="app-card" style={{ padding: "16px 18px" }}>
      <div style={{
        width: 34, height: 34, borderRadius: 9,
        background: iconBg, marginBottom: 10,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        {icon}
      </div>
      <h3 style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-1)", margin: 0 }}>{title}</h3>
      <p style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 6, lineHeight: 1.6 }}>{text}</p>
    </div>
  );
}

/* ── Data fetching ── */
async function getDashboardData(companyId: string) {
  const now       = new Date();
  const weekStart = new Date(now); weekStart.setDate(now.getDate() - 7);
  const dayEnd    = new Date(now); dayEnd.setHours(23, 59, 59, 999);

  const [newLeadCount, proposalCount, openDealCount, upcomingFollowUpCount, priorityLeads, todayTasks] =
    await Promise.all([
      prisma.lead.count({ where: { companyId, createdAt: { gte: weekStart } } }),
      prisma.deal.count({ where: { lead: { companyId }, status: "PROPOSAL_SENT" } }),
      prisma.deal.count({ where: { lead: { companyId }, status: { in: ["OPEN","PROPOSAL_SENT","NEGOTIATION"] } } }),
      prisma.followUp.count({ where: { companyId, status: "SCHEDULED", dueAt: { gte: now } } }),
      prisma.lead.findMany({
        where: { companyId },
        include: { service: true },
        orderBy: [{ score: "desc" }, { updatedAt: "desc" }],
        take: 6,
      }),
      prisma.followUp.findMany({
        where: { companyId, status: "SCHEDULED", dueAt: { gte: now, lte: dayEnd } },
        include: { lead: true },
        orderBy: { dueAt: "asc" },
        take: 5,
      }),
    ]);

  return { newLeadCount, proposalCount, openDealCount, upcomingFollowUpCount, priorityLeads, todayTasks };
}

/* ── Helpers ── */
function nextAction(status: string) {
  if (status === "HOT")  return "جاهز لتواصل المبيعات";
  if (status === "WARM") return "يحتاج متابعة اليوم";
  if (status === "COLD") return "متابعة لاحقة";
  if (status === "LOST") return "إعادة تفعيل لاحقًا";
  return "تأهيل الاحتياج";
}

function displayFollowUpKind(kind: string) {
  if (kind === "BOOKING")                return "موعد عرض توضيحي";
  if (kind === "CHECK_DECISION")         return "مراجعة قرار العميل";
  if (kind === "CONTINUE_QUALIFICATION") return "استكمال التأهيل";
  if (kind === "RECOVER_OBJECTION")      return "معالجة اعتراض";
  if (kind === "REENGAGE_LOST")          return "إعادة تواصل";
  return uiLabel(kind);
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(date);
}