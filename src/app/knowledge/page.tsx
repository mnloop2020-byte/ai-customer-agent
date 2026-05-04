// src/app/knowledge/page.tsx
// ✅ استبدل الملف الموجود بهذا الملف كاملاً
// ✅ لم يتغير أي منطق أو AI — فقط تحسين الواجهة

import { BookOpen, Database, FileText, Globe, Plus, Sparkles } from "lucide-react";
import { AppShell }          from "@/components/app-shell";
import { KnowledgeWorkspace } from "@/components/knowledge-workspace";
import { PageHeader }        from "@/components/page-header";
import { getCurrentUser }    from "@/lib/auth/session";
import { prisma }            from "@/lib/db";

export default async function KnowledgePage() {
  const user = await getCurrentUser();
  const documents = user
    ? await prisma.knowledgeDocument.findMany({
        where: { companyId: user.companyId },
        include: { _count: { select: { chunks: true } } },
        orderBy: { updatedAt: "desc" },
      })
    : [];

  const totalChunks  = documents.reduce((t, d) => t + d._count.chunks, 0);
  const readyCount   = documents.filter((d) => d.status === "CURRENT").length;
  const pendingCount = documents.filter((d) => d.status !== "CURRENT").length;

  return (
    <AppShell>
      <PageHeader
        eyebrow="المعلومات التي يستخدمها المساعد"
        title="مصادر المعرفة"
        actions={
          <button
            className="btn-primary inline-flex h-9 items-center gap-2 rounded-lg px-4 text-sm"
            style={{ cursor: "pointer" }}
          >
            <Plus size={14} />
            إضافة مصدر
          </button>
        }
      />

      {/* ── Stats row ── */}
      <section
        className="animate-fade-up anim-d1"
        style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 20 }}
      >
        <KnowledgeStat label="مصادر المعرفة"   value={String(documents.length)} icon={Database}  color="var(--accent)" />
        <KnowledgeStat label="مقاطع نصية"       value={String(totalChunks)}     icon={FileText}  color="#6366f1"       />
        <KnowledgeStat label="جاهزة للاستخدام"  value={String(readyCount)}      icon={Sparkles}  color="#10b981"       />
        <KnowledgeStat label="قيد المعالجة"     value={String(pendingCount)}    icon={Globe}     color="#f59e0b"       />
      </section>

      {/* ── Info banner (only when empty) ── */}
      {documents.length === 0 && (
        <div
          className="animate-fade-up anim-d2"
          style={{
            background: "linear-gradient(135deg, #eff6ff 0%, #eef2ff 100%)",
            border: "1px solid #bfdbfe",
            borderRadius: "var(--r-lg)",
            padding: "20px 24px",
            marginBottom: 20,
            display: "flex", alignItems: "flex-start", gap: 14,
          }}
        >
          <span style={{
            width: 38, height: 38, borderRadius: 10, flexShrink: 0,
            background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <BookOpen size={18} color="#fff" />
          </span>
          <div>
            <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", margin: "0 0 4px" }}>
              أضف أول مصدر معرفة
            </h3>
            <p style={{ fontSize: 13, color: "var(--text-3)", margin: 0, lineHeight: 1.6 }}>
              المساعد يستخدم مصادر المعرفة للرد على أسئلة العملاء بدقة.
              أضف ملف PDF، أو نصاً عن خدماتك، أو رابط صفحة ويب.
            </p>
          </div>
        </div>
      )}

      {/* ── Workspace (existing component - no logic change) ── */}
      <div className="animate-fade-up anim-d3">
        <KnowledgeWorkspace
          documents={documents.map((document) => ({
            id: document.id,
            title: document.title,
            status: document.status,
            sourceName: document.sourceName,
            content: document.content,
            sourceType: document.sourceType === "PDF" ? "PDF" : "TEXT",
            chunkCount: document._count.chunks,
            updatedAt: formatDate(document.updatedAt),
          }))}
        />
      </div>
    </AppShell>
  );
}

/* ── Stat Card ── */
function KnowledgeStat({ label, value, icon: Icon, color }: {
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
          <Icon size={13} style={{ color }} />
        </span>
      </div>
      <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-1)", letterSpacing: "-0.02em" }}>
        {value}
      </div>
    </div>
  );
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
