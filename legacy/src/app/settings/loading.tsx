// src/app/settings/loading.tsx
import { AppShell } from "@/components/app-shell";
import { PageHeader } from "@/components/page-header";

export default function SettingsLoading() {
  return (
    <AppShell>
      <PageHeader eyebrow="إعدادات الحساب وتجربة العملاء" title="الإعدادات" />

      {/* Tabs nav */}
      <div style={{
        display: "flex", gap: 4,
        borderBottom: "2px solid var(--border)",
        marginBottom: 20,
      }}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} style={{ padding: "9px 14px" }}>
            <div className="skeleton" style={{ width: 70 + i * 10, height: 13, borderRadius: 4 }} />
          </div>
        ))}
      </div>

      {/* Section: معلومات الشركة */}
      <SectionSkeleton rows={5} />

      {/* Section: التكاملات */}
      <div className="app-card" style={{ overflow: "hidden", marginBottom: 12 }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "14px 20px",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-3)",
        }}>
          <div className="skeleton" style={{ width: 30, height: 30, borderRadius: 8 }} />
          <div>
            <div className="skeleton" style={{ width: 100, height: 13, borderRadius: 4, marginBottom: 5 }} />
            <div className="skeleton" style={{ width: 160, height: 11, borderRadius: 4 }} />
          </div>
        </div>
        <div style={{ padding: "18px 20px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} style={{
              background: "var(--bg-3)", border: "1px solid var(--border)",
              borderRadius: 8, padding: "12px 14px",
              display: "flex", gap: 10,
            }}>
              <div className="skeleton" style={{ width: 28, height: 28, borderRadius: 6, flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <div className="skeleton" style={{ width: 80, height: 13, borderRadius: 4 }} />
                  <div className="skeleton" style={{ width: 45, height: 20, borderRadius: 20 }} />
                </div>
                <div className="skeleton" style={{ width: "80%", height: 11, borderRadius: 4 }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Section: المتابعات */}
      <div className="app-card" style={{ overflow: "hidden", marginBottom: 12 }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "14px 20px",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-3)",
        }}>
          <div className="skeleton" style={{ width: 30, height: 30, borderRadius: 8 }} />
          <div>
            <div className="skeleton" style={{ width: 140, height: 13, borderRadius: 4, marginBottom: 5 }} />
            <div className="skeleton" style={{ width: 200, height: 11, borderRadius: 4 }} />
          </div>
        </div>
        <div style={{ padding: "18px 20px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 14 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} style={{
                background: "var(--bg-3)", border: "1px solid var(--border)",
                borderRadius: 8, padding: "12px 14px",
              }}>
                <div className="skeleton" style={{ width: 60, height: 11, borderRadius: 4, marginBottom: 8 }} />
                <div className="skeleton" style={{ width: 50, height: 14, borderRadius: 4 }} />
              </div>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="skeleton" style={{ width: 220, height: 13, borderRadius: 4 }} />
            <div className="skeleton" style={{ width: 110, height: 36, borderRadius: 8 }} />
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function SectionSkeleton({ rows }: { rows: number }) {
  return (
    <div className="app-card" style={{ overflow: "hidden", marginBottom: 12 }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 10,
        padding: "14px 20px",
        borderBottom: "1px solid var(--border)",
        background: "var(--bg-3)",
      }}>
        <div className="skeleton" style={{ width: 30, height: 30, borderRadius: 8 }} />
        <div>
          <div className="skeleton" style={{ width: 100, height: 13, borderRadius: 4, marginBottom: 5 }} />
          <div className="skeleton" style={{ width: 180, height: 11, borderRadius: 4 }} />
        </div>
      </div>
      <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i}>
            <div className="skeleton" style={{ width: 80, height: 11, borderRadius: 4, marginBottom: 7 }} />
            <div className="skeleton" style={{ width: "100%", height: 40, borderRadius: 8 }} />
          </div>
        ))}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <div className="skeleton" style={{ width: 100, height: 40, borderRadius: 8 }} />
        </div>
      </div>
    </div>
  );
}