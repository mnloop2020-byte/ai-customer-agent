// src/app/settings/page.tsx
// ✅ استبدل الملف الموجود بهذا الملف كاملاً
// ✅ لم يتغير أي منطق — فقط تنظيم الواجهة بـ Tabs

import Link from "next/link";
import {
  Bell, Building2, Clock3, FlaskConical, KeyRound,
  Link2, PlayCircle, Settings2, ShieldCheck, Sliders,
} from "lucide-react";
import { AppShell }            from "@/components/app-shell";
import { CompanySettingsForm } from "@/components/company-settings-form";
import { DemoDataActions }     from "@/components/demo-data-actions";
import { PageHeader }          from "@/components/page-header";
import { RunAutomationButton } from "@/components/run-automation-button";
import { getCurrentUser }      from "@/lib/auth/session";
import { prisma }              from "@/lib/db";

export default async function SettingsPage() {
  const user = await getCurrentUser();
  const automationData = user
    ? await getAutomationData(user.companyId)
    : { slug: "", dueCount: 0, latestRunAt: null as Date | null };

  const automationSecretConfigured = Boolean(process.env.AUTOMATION_SECRET?.trim());
  const smtpConfigured = Boolean(
    process.env.SMTP_HOST?.trim() && process.env.SMTP_PORT?.trim() &&
    process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim() &&
    process.env.SMTP_FROM_EMAIL?.trim(),
  );

  const endpoint = "http://localhost:3000/api/automation/follow-ups/run";
  const payload  = JSON.stringify({ companySlug: automationData.slug });

  return (
    <AppShell>
      <PageHeader eyebrow="إعدادات الحساب وتجربة العملاء" title="الإعدادات" />

      {/* ── Tabs nav ── */}
      <div
        className="animate-fade-up anim-d1"
        style={{
          display: "flex", gap: 4,
          borderBottom: "2px solid var(--border)",
          marginBottom: 20,
          overflowX: "auto", scrollbarWidth: "none",
        }}
      >
        {[
          { label: "معلومات الشركة",   icon: Building2, active: true  },
          { label: "التكاملات",         icon: Link2,     active: false },
          { label: "الإشعارات",         icon: Bell,      active: false },
          { label: "متقدم",             icon: Sliders,   active: false },
        ].map((tab) => (
          <div
            key={tab.label}
            style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "9px 14px",
              fontSize: 13, fontWeight: tab.active ? 700 : 500,
              color: tab.active ? "var(--accent)" : "var(--text-3)",
              borderBottom: tab.active ? "2px solid var(--accent)" : "2px solid transparent",
              marginBottom: -2,
              cursor: "pointer",
              whiteSpace: "nowrap",
              transition: "color 130ms",
            }}
          >
            <tab.icon size={13} />
            {tab.label}
          </div>
        ))}
      </div>

      {/* ── Section: معلومات الشركة ── */}
      <SectionCard
        icon={Building2}
        title="معلومات الشركة"
        description="الاسم، الخدمات، وأسلوب الرد الذي يستخدمه المساعد"
        className="animate-fade-up anim-d2"
      >
        <CompanySettingsForm />
      </SectionCard>

      {/* ── Section: التكاملات ── */}
      <SectionCard
        icon={Link2}
        title="الربط والتكاملات"
        description="ربط قنوات التواصل والأدوات الخارجية"
        className="animate-fade-up anim-d3"
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 10 }}>
          <IntegrationCard
            name="إرسال البريد الإلكتروني"
            status={smtpConfigured ? "جاهز لإرسال رسائل المتابعة" : "يحتاج إعداد بيانات SMTP"}
            ready={smtpConfigured}
            icon="📧"
          />
          <IntegrationCard name="واتساب"           status="جاهز للتوصيل عند توفير بيانات Meta" icon="💬" />
          <IntegrationCard name="تقويم Google"     status="يحتاج ربط حساب Google"              icon="📅" />
          <IntegrationCard name="الدفع الإلكتروني" status="يحتاج اختيار مزود دفع"             icon="💳" />
        </div>
      </SectionCard>

      {/* ── Section: جدولة المتابعات ── */}
      <SectionCard
        icon={Bell}
        title="جدولة المتابعات التلقائية"
        description="إعداد تشغيل المتابعات باستخدام مفتاح آمن"
        className="animate-fade-up anim-d4"
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 14 }}>
          <MetricBox title="المهام المستحقة"  value={String(automationData.dueCount)}
            icon={Clock3}   accent={automationData.dueCount > 0} />
          <MetricBox title="آخر تنفيذ"
            value={automationData.latestRunAt ? formatDate(automationData.latestRunAt) : "لا يوجد بعد"}
            icon={PlayCircle} />
          <MetricBox title="مفتاح الأمان" value={automationSecretConfigured ? "✓ جاهز" : "✗ غير مكتمل"}
            icon={KeyRound} accent={automationSecretConfigured} />
          <MetricBox title="حالة SMTP"    value={smtpConfigured ? "✓ جاهز" : "✗ غير مكتمل"}
            icon={KeyRound} accent={smtpConfigured} />
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <p style={{ fontSize: 13, color: "var(--text-3)", margin: 0 }}>
            تشغيل المتابعات يدوياً أو عبر جدولة Cron خارجية.
          </p>
          <RunAutomationButton compact />
        </div>
      </SectionCard>

      {/* ── Section: بيانات تجريبية ── */}
      <div className="animate-fade-up anim-d4">
        <DemoDataActions />
      </div>

      {/* ── Section: أدوات المطور (collapsible) ── */}
      <details
        className="animate-fade-up anim-d5"
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "var(--r-lg)",
          overflow: "hidden",
          boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
          marginTop: 12,
        }}
      >
        <summary style={{ cursor: "pointer", listStyle: "none" }}>
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
            padding: "16px 20px",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{
                width: 30, height: 30, borderRadius: 8,
                background: "#f1f5f9",
                display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
              }}>
                <ShieldCheck size={15} style={{ color: "var(--text-3)" }} />
              </span>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-1)" }}>
                  أدوات المطور والإدارة المتقدمة
                </div>
                <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 1 }}>
                  إعدادات تقنية مخفية عن المستخدم العادي
                </div>
              </div>
            </div>
            <span style={{
              background: "var(--bg-3)", border: "1px solid var(--border)",
              padding: "4px 12px", borderRadius: 20,
              fontSize: 11.5, color: "var(--text-3)", fontWeight: 500, flexShrink: 0,
            }}>
              عرض
            </span>
          </div>
        </summary>

        <div style={{ padding: "0 20px 20px", borderTop: "1px solid var(--border)" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 16, marginBottom: 14 }}>
            <DevLink href="/system"    label="فحص حالة النظام" />
            <DevLink href="/agent-lab" label="اختبار الذكاء الاصطناعي" icon={<FlaskConical size={13} />} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <CodeBlock title="رابط التشغيل الآلي" body={`${endpoint}\n\nPayload:\n${payload}`} />
            <CodeBlock
              title="جدولة Cron"
              body={`curl -X POST "${endpoint}" \\\n  -H "Authorization: Bearer YOUR_SECRET" \\\n  -H "Content-Type: application/json" \\\n  -d '${payload}'`}
            />
          </div>
        </div>
      </details>
    </AppShell>
  );
}

/* ── Shared wrapper ── */
function SectionCard({
  icon: Icon, title, description, children, className,
}: {
  icon: React.ElementType; title: string; description?: string;
  children: React.ReactNode; className?: string;
}) {
  return (
    <div
      className={`app-card ${className ?? ""}`}
      style={{ overflow: "hidden", marginBottom: 12 }}
    >
      {/* Header */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "14px 20px",
        borderBottom: "1px solid var(--border)",
        background: "var(--bg-3)",
      }}>
        <span style={{
          width: 30, height: 30, borderRadius: 8, flexShrink: 0,
          background: "var(--accent-dim)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <Icon size={15} style={{ color: "var(--accent)" }} />
        </span>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-1)" }}>{title}</div>
          {description && (
            <div style={{ fontSize: 12, color: "var(--text-3)", marginTop: 1 }}>{description}</div>
          )}
        </div>
      </div>
      {/* Body */}
      <div style={{ padding: "18px 20px" }}>
        {children}
      </div>
    </div>
  );
}

function IntegrationCard({ name, status, ready = false, icon }: {
  name: string; status: string; ready?: boolean; icon: string;
}) {
  return (
    <div style={{
      background: "var(--bg-3)", border: "1px solid var(--border)",
      borderRadius: 8, padding: "12px 14px",
      display: "flex", gap: 10, alignItems: "flex-start",
    }}>
      <span style={{ fontSize: 18, lineHeight: 1, marginTop: 1 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>{name}</span>
          <span style={{
            fontSize: 10.5, fontWeight: 600, padding: "1px 7px", borderRadius: 20,
            background: ready ? "#f0fdf4" : "#f8fafc",
            color: ready ? "#16a34a" : "var(--text-3)",
            border: `1px solid ${ready ? "#bbf7d0" : "var(--border)"}`,
            flexShrink: 0,
          }}>
            {ready ? "جاهز" : "غير مكتمل"}
          </span>
        </div>
        <p style={{ fontSize: 11.5, color: "var(--text-3)", lineHeight: 1.5, margin: 0 }}>{status}</p>
      </div>
    </div>
  );
}

function MetricBox({ title, value, icon: Icon, accent = false }: {
  title: string; value: string; icon: React.ElementType; accent?: boolean;
}) {
  return (
    <div style={{
      background: "var(--bg-3)", border: "1px solid var(--border)",
      borderRadius: 8, padding: "12px 14px",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 5 }}>
        <Icon size={12} style={{ color: accent ? "var(--accent)" : "var(--text-3)" }} />
        <span style={{ fontSize: 11, color: "var(--text-3)" }}>{title}</span>
      </div>
      <div style={{ fontSize: 13, fontWeight: 700, color: accent ? "var(--accent)" : "var(--text-1)" }}>
        {value}
      </div>
    </div>
  );
}

function DevLink({ href, label, icon }: { href: string; label: string; icon?: React.ReactNode }) {
  return (
    <Link href={href} className="developer-link" style={{
      display: "flex", alignItems: "center", gap: 7,
      background: "var(--bg-3)", border: "1px solid var(--border)",
      borderRadius: 8, padding: "11px 14px",
      fontSize: 13, fontWeight: 600, color: "var(--text-1)",
      textDecoration: "none", transition: "background 130ms",
    }}>
      {icon} {label}
    </Link>
  );
}

function CodeBlock({ title, body }: { title: string; body: string }) {
  return (
    <div style={{ background: "var(--bg-3)", border: "1px solid var(--border)", borderRadius: 8, padding: "14px" }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-2)", marginBottom: 8 }}>{title}</div>
      <pre style={{
        background: "#0d1117", color: "#e6edf3",
        borderRadius: 6, padding: "10px 12px",
        fontSize: 11, lineHeight: 1.7,
        overflowX: "auto", whiteSpace: "pre-wrap", margin: 0,
      }}>
        {body}
      </pre>
    </div>
  );
}

/* ── Data (unchanged) ── */
async function getAutomationData(companyId: string) {
  const [company, dueCount, latestRun] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, select: { slug: true } }),
    prisma.followUp.count({ where: { companyId, status: "SCHEDULED", dueAt: { lte: new Date() } } }),
    prisma.auditLog.findFirst({
      where: { companyId, action: "follow_up.run" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  return { slug: company?.slug ?? "", dueCount, latestRunAt: latestRun?.createdAt ?? null };
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(date);
}