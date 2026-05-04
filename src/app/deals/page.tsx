// src/app/deals/page.tsx
// ✅ استبدل الملف الموجود بهذا الملف كاملاً
// ✅ لم يتغير أي منطق أو بيانات — فقط الواجهة

import { CircleDollarSign, HandCoins, LayoutKanban, TrendingUp } from "lucide-react";
import { AppShell }          from "@/components/app-shell";
import { DealStatusActions } from "@/components/deal-status-actions";
import { PageHeader }        from "@/components/page-header";
import { getCurrentUser }    from "@/lib/auth/session";
import { prisma }            from "@/lib/db";
import { channelLabel, statusLabel } from "@/lib/ui-labels";

/* ── Pipeline stages config ── */
const STAGES = [
  { key: "OPEN",          label: "جديد",       color: "#6366f1", bg: "#eef2ff", border: "#c7d2fe" },
  { key: "PROPOSAL_SENT", label: "عرض مرسل",   color: "#f59e0b", bg: "#fffbeb", border: "#fde68a" },
  { key: "NEGOTIATION",   label: "تفاوض",       color: "#0ea5e9", bg: "#f0f9ff", border: "#bae6fd" },
  { key: "WON",           label: "مغلقة ✓",    color: "#10b981", bg: "#f0fdf4", border: "#bbf7d0" },
  { key: "LOST",          label: "خسرنا",      color: "#ef4444", bg: "#fff1f2", border: "#fecdd3" },
] as const;

export default async function DealsPage() {
  const user = await getCurrentUser();
  const data = user ? await getDealsData(user.companyId) : null;

  // Group deals by status
  const grouped: Record<string, typeof data.deals> = {};
  for (const stage of STAGES) grouped[stage.key] = [];
  if (data) {
    for (const deal of data.deals) {
      if (grouped[deal.status]) grouped[deal.status].push(deal);
      else grouped["OPEN"].push(deal); // fallback
    }
  }

  return (
    <AppShell>
      <PageHeader
        eyebrow="مسار المبيعات"
        title="Pipeline الصفقات"
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <LayoutKanban size={14} style={{ color: "var(--text-3)" }} />
            <span style={{ fontSize: 12, color: "var(--text-3)", fontWeight: 500 }}>عرض Kanban</span>
          </div>
        }
      />

      {/* ── Metrics row ── */}
      <section
        className="animate-fade-up anim-d1"
        style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}
      >
        <MetricCard label="قيمة الصفقات المفتوحة" value={formatMoney(data?.openValue ?? 0)}   icon={CircleDollarSign} color="var(--accent)" />
        <MetricCard label="الإيراد المكتسب"        value={formatMoney(data?.wonValue ?? 0)}    icon={HandCoins}        color="#10b981" />
        <MetricCard label="صفقات مفتوحة"           value={String(data?.openCount ?? 0)}        icon={TrendingUp}       color="#f59e0b" />
        <MetricCard label="صفقات رابحة"            value={String(data?.wonCount ?? 0)}         icon={HandCoins}        color="#6366f1" />
      </section>

      {/* ── Kanban Board ── */}
      <section
        className="animate-fade-up anim-d2"
        style={{
          display: "flex",
          gap: 12,
          overflowX: "auto",
          paddingBottom: 16,
          alignItems: "flex-start",
          scrollbarWidth: "thin",
        }}
      >
        {STAGES.map((stage) => {
          const cards = grouped[stage.key] ?? [];
          return (
            <div
              key={stage.key}
              style={{
                flex: "0 0 260px",
                minWidth: 260,
                display: "flex",
                flexDirection: "column",
                gap: 0,
              }}
            >
              {/* Column header */}
              <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "10px 14px",
                background: stage.bg,
                border: `1px solid ${stage.border}`,
                borderRadius: "10px 10px 0 0",
                borderBottom: "none",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <span style={{
                    width: 8, height: 8, borderRadius: "50%",
                    background: stage.color, flexShrink: 0,
                  }} />
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: stage.color }}>
                    {stage.label}
                  </span>
                </div>
                <span style={{
                  background: stage.color + "22",
                  color: stage.color,
                  border: `1px solid ${stage.border}`,
                  borderRadius: 20,
                  padding: "1px 8px",
                  fontSize: 11, fontWeight: 700,
                }}>
                  {cards.length}
                </span>
              </div>

              {/* Cards container */}
              <div style={{
                background: "var(--bg-3)",
                border: `1px solid ${stage.border}`,
                borderRadius: "0 0 10px 10px",
                borderTop: "none",
                minHeight: 120,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                padding: 10,
              }}>
                {cards.length === 0 ? (
                  <div style={{
                    display: "flex", flexDirection: "column", alignItems: "center",
                    justifyContent: "center", padding: "24px 12px",
                    color: "var(--text-3)", fontSize: 12, textAlign: "center",
                    gap: 6,
                  }}>
                    <div style={{
                      width: 32, height: 32, borderRadius: 8,
                      background: "var(--border)",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      opacity: 0.5,
                    }}>
                      <LayoutKanban size={14} color="var(--text-3)" />
                    </div>
                    لا توجد صفقات
                  </div>
                ) : (
                  cards.map((deal) => (
                    <DealCard key={deal.id} deal={deal} stageColor={stage.color} />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </section>
    </AppShell>
  );
}

/* ── Deal Card ── */
function DealCard({ deal, stageColor }: {
  deal: Awaited<ReturnType<typeof getDealsData>>["deals"][0];
  stageColor: string;
}) {
  return (
    <div style={{
      background: "var(--surface)",
      border: "1px solid var(--border)",
      borderRadius: 8,
      padding: "12px 14px",
      display: "flex",
      flexDirection: "column",
      gap: 8,
      boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
      transition: "box-shadow 140ms, border-color 140ms",
      cursor: "default",
    }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLElement).style.boxShadow = "0 4px 12px rgba(0,0,0,0.08)";
        (e.currentTarget as HTMLElement).style.borderColor = "var(--border-strong)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.boxShadow = "0 1px 3px rgba(0,0,0,0.04)";
        (e.currentTarget as HTMLElement).style.borderColor = "var(--border)";
      }}
    >
      {/* Deal title */}
      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)", lineHeight: 1.4 }}>
        {deal.title}
      </div>

      {/* Lead name */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <div style={{
          width: 22, height: 22, borderRadius: "50%", flexShrink: 0,
          background: stageColor + "22",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 10, fontWeight: 700, color: stageColor,
        }}>
          {(deal.lead.fullName ?? "؟").charAt(0)}
        </div>
        <span style={{ fontSize: 12, color: "var(--text-2)", fontWeight: 500 }}>
          {deal.lead.fullName ?? deal.lead.companyName ?? "زائر محادثة الموقع"}
        </span>
      </div>

      {/* Footer: value + actions */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)",
      }}>
        <span style={{
          fontSize: 13, fontWeight: 700,
          color: deal.status === "WON" ? "#10b981" : "var(--text-1)",
        }}>
          {formatMoney(Number(deal.value ?? 0), deal.currency)}
        </span>
        <div style={{ scale: "0.9", transformOrigin: "left center" }}>
          <DealStatusActions dealId={deal.id} status={deal.status} />
        </div>
      </div>

      {/* Channel + date */}
      <div style={{ fontSize: 11, color: "var(--text-3)" }}>
        {channelLabel(deal.lead.channel)} · {formatDate(deal.createdAt)}
      </div>
    </div>
  );
}

/* ── Metric Card ── */
function MetricCard({ label, value, icon: Icon, color }: {
  label: string; value: string; icon: React.ElementType; color: string;
}) {
  return (
    <div className="app-card" style={{ padding: "14px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 500 }}>{label}</span>
        <span style={{
          width: 28, height: 28, borderRadius: 7,
          background: `${color}14`,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <Icon size={14} style={{ color }} />
        </span>
      </div>
      <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-1)", letterSpacing: "-0.02em" }}>
        {value}
      </div>
    </div>
  );
}

/* ── Data (unchanged) ── */
async function getDealsData(companyId: string) {
  const deals = await prisma.deal.findMany({
    where: { lead: { companyId } },
    include: { lead: true },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  const open = deals.filter((d) => ["OPEN","PROPOSAL_SENT","NEGOTIATION"].includes(d.status));
  const won  = deals.filter((d) => d.status === "WON");
  return { deals, openCount: open.length, wonCount: won.length, openValue: sum(open), wonValue: sum(won) };
}

function sum(deals: Array<{ value: { toString(): string } | null }>) {
  return deals.reduce((t, d) => t + Number(d.value?.toString() ?? 0), 0);
}
function formatMoney(value: number, currency = "USD") {
  return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}
function formatDate(date: Date) {
  return new Intl.DateTimeFormat("ar", { dateStyle: "short" }).format(date);
}