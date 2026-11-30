// src/app/deals/loading.tsx
import { AppShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";

const STAGES = [
  { color: "#6366f1", bg: "#eef2ff", border: "#c7d2fe" },
  { color: "#f59e0b", bg: "#fffbeb", border: "#fde68a" },
  { color: "#0ea5e9", bg: "#f0f9ff", border: "#bae6fd" },
  { color: "#10b981", bg: "#f0fdf4", border: "#bbf7d0" },
  { color: "#ef4444", bg: "#fff1f2", border: "#fecdd3" },
];

export default function DealsLoading() {
  return (
    <AppShell>
      <PageHeader eyebrow="مسار المبيعات" title="Pipeline الصفقات" />

      {/* Metrics row */}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="app-card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
              <div className="skeleton" style={{ width: 80, height: 12, borderRadius: 4 }} />
              <div className="skeleton" style={{ width: 28, height: 28, borderRadius: 7 }} />
            </div>
            <div className="skeleton" style={{ width: 80, height: 28, borderRadius: 4 }} />
          </div>
        ))}
      </section>

      {/* Kanban board */}
      <section style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 16, alignItems: "flex-start" }}>
        {STAGES.map((stage, si) => (
          <div key={si} style={{ flex: "0 0 260px", minWidth: 260 }}>
            {/* Column header */}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "10px 14px",
              background: stage.bg,
              border: `1px solid ${stage.border}`,
              borderRadius: "10px 10px 0 0",
              borderBottom: "none",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: stage.color }} />
                <div className="skeleton" style={{ width: 60, height: 13, borderRadius: 4 }} />
              </div>
              <div className="skeleton" style={{ width: 24, height: 20, borderRadius: 20 }} />
            </div>

            {/* Cards */}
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
              {Array.from({ length: si === 0 ? 3 : si === 1 ? 2 : si === 2 ? 1 : 0 }).map((_, ci) => (
                <div key={ci} className="deal-card" style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="skeleton" style={{ width: "80%", height: 14, borderRadius: 4 }} />
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div className="skeleton" style={{ width: 22, height: 22, borderRadius: "50%" }} />
                    <div className="skeleton" style={{ width: 90, height: 12, borderRadius: 4 }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                    <div className="skeleton" style={{ width: 55, height: 14, borderRadius: 4 }} />
                    <div className="skeleton" style={{ width: 70, height: 26, borderRadius: 6 }} />
                  </div>
                  <div className="skeleton" style={{ width: "50%", height: 11, borderRadius: 4 }} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    </AppShell>
  );
}