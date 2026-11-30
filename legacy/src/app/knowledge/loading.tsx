// src/app/knowledge/loading.tsx
import { AppShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";

export default function KnowledgeLoading() {
  return (
    <AppShell>
      <PageHeader
        eyebrow="المعلومات التي يستخدمها المساعد"
        title="مصادر المعرفة"
        actions={
          <div className="skeleton" style={{ width: 100, height: 36, borderRadius: 8 }} />
        }
      />

      {/* Stats row */}
      <section style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="app-card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
              <div className="skeleton" style={{ width: 70, height: 12, borderRadius: 4 }} />
              <div className="skeleton" style={{ width: 28, height: 28, borderRadius: 7 }} />
            </div>
            <div className="skeleton" style={{ width: 40, height: 28, borderRadius: 4 }} />
          </div>
        ))}
      </section>

      {/* Workspace area */}
      <div className="app-card" style={{ overflow: "hidden" }}>
        {/* Toolbar */}
        <div style={{
          padding: "12px 16px",
          borderBottom: "1px solid var(--border)",
          display: "flex", gap: 8,
        }}>
          <div className="skeleton" style={{ flex: 1, height: 36, borderRadius: 8 }} />
          <div className="skeleton" style={{ width: 90, height: 36, borderRadius: 8 }} />
        </div>

        {/* Document rows */}
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "14px 16px",
            borderBottom: "1px solid var(--border)",
          }}>
            <div className="skeleton" style={{ width: 36, height: 36, borderRadius: 8, flexShrink: 0 }} />
            <div style={{ flex: 1 }}>
              <div className="skeleton" style={{ width: 160 + (i % 3) * 40, height: 13, borderRadius: 4, marginBottom: 6 }} />
              <div className="skeleton" style={{ width: 100, height: 11, borderRadius: 4 }} />
            </div>
            <div className="skeleton" style={{ width: 55, height: 22, borderRadius: 20 }} />
            <div className="skeleton" style={{ width: 40, height: 12, borderRadius: 4 }} />
            <div className="skeleton" style={{ width: 28, height: 28, borderRadius: 6 }} />
          </div>
        ))}
      </div>
    </AppShell>
  );
}