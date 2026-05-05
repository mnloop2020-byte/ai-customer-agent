// src/app/leads/loading.tsx
import { AppShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";

export default function LeadsLoading() {
  return (
    <AppShell>
      <PageHeader
        eyebrow="إدارة العملاء المحتملين"
        title="العملاء"
        actions={
          <div style={{ display: "flex", gap: 8 }}>
            <div className="skeleton" style={{ width: 110, height: 44, borderRadius: 8 }} />
            <div className="skeleton" style={{ width: 110, height: 44, borderRadius: 8 }} />
          </div>
        }
      />

      {/* Stats row */}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", gap: 10, marginBottom: 20 }}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="app-card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
              <div className="skeleton" style={{ width: 60, height: 12, borderRadius: 4 }} />
              <div className="skeleton" style={{ width: 28, height: 28, borderRadius: 7 }} />
            </div>
            <div className="skeleton" style={{ width: 40, height: 26, borderRadius: 4 }} />
          </div>
        ))}
      </section>

      {/* Toolbar */}
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <div className="skeleton" style={{ flex: 1, height: 40, borderRadius: 8 }} />
        <div className="skeleton" style={{ width: 80, height: 40, borderRadius: 8 }} />
        <div className="skeleton" style={{ width: 80, height: 40, borderRadius: 8 }} />
        <div className="skeleton" style={{ width: 80, height: 40, borderRadius: 8 }} />
        <div className="skeleton" style={{ width: 90, height: 40, borderRadius: 8 }} />
      </div>

      {/* Table */}
      <div className="app-card" style={{ overflow: "hidden" }}>
        {/* Table header */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "2fr 1fr 1fr 1fr 1fr 80px",
          gap: 12,
          padding: "10px 14px",
          background: "var(--bg-3)",
          borderBottom: "1px solid var(--border)",
        }}>
          {["العميل", "الخدمة", "النقاط", "الحالة", "القناة", ""].map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 12, borderRadius: 4, width: "60%" }} />
          ))}
        </div>

        {/* Table rows */}
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} style={{
            display: "grid",
            gridTemplateColumns: "2fr 1fr 1fr 1fr 1fr 80px",
            gap: 12,
            padding: "11px 14px",
            borderBottom: "1px solid var(--border)",
            alignItems: "center",
          }}>
            {/* Name + company */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div className="skeleton" style={{ width: 34, height: 34, borderRadius: "50%", flexShrink: 0 }} />
              <div>
                <div className="skeleton" style={{ width: 100 + (i % 3) * 20, height: 13, borderRadius: 4, marginBottom: 5 }} />
                <div className="skeleton" style={{ width: 60, height: 11, borderRadius: 4 }} />
              </div>
            </div>
            <div className="skeleton" style={{ width: 70, height: 12, borderRadius: 4 }} />
            <div className="skeleton" style={{ width: 36, height: 24, borderRadius: 20 }} />
            <div className="skeleton" style={{ width: 55, height: 22, borderRadius: 20 }} />
            <div className="skeleton" style={{ width: 55, height: 22, borderRadius: 20 }} />
            <div className="skeleton" style={{ width: 60, height: 28, borderRadius: 6 }} />
          </div>
        ))}
      </div>
    </AppShell>
  );
}