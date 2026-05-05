"use client";

import React, { useMemo, useState } from "react";
import {
  Plus, Search, UserPlus, ChevronDown, ChevronUp,
  Flame, Thermometer, Snowflake, HelpCircle, XCircle,
  PanelRightClose, PanelRightOpen, LayoutList, Kanban,
  Phone, Mail, Clock, TrendingUp, ArrowLeft,
} from "lucide-react";
import { channelLabel, uiLabel } from "@/lib/ui-labels";
import { ReEngageModal, ReEngageTriggerButton } from "./re-engage-modal";

/* ─────────────────── Types ─────────────────── */

type LeadRow = {
  id: string;
  name: string;
  company?: string;
  channel: string;
  intent: string;
  score: number;
  status: "Hot" | "Warm" | "Cold" | "Unqualified" | "Lost";
  service: string;
  budget: string;
  timeline: string;
  route: string;
  qualification: string;
  stage: string;
  missing: string;
  recommendedOffer: string;
  followUpKind: string;
  lostReason: string;
  reEngagement: string;
  next: string;
};

type ViewMode = "list" | "pipeline";

const STATUSES: Array<LeadRow["status"]> = ["Hot", "Warm", "Cold", "Unqualified", "Lost"];

const STATUS_CONFIG: Record<LeadRow["status"], {
  bg: string; color: string; border: string; label: string;
  icon: React.ElementType; headerBg: string; headerColor: string;
}> = {
  Hot:         { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca",  label: "ساخن 🔥",   icon: Flame,       headerBg: "#fee2e2", headerColor: "#991b1b" },
  Warm:        { bg: "#fffbeb", color: "#b45309", border: "#fde68a",  label: "دافئ ✨",   icon: Thermometer, headerBg: "#fef3c7", headerColor: "#92400e" },
  Cold:        { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe",  label: "بارد ❄️",   icon: Snowflake,   headerBg: "#dbeafe", headerColor: "#1e40af" },
  Unqualified: { bg: "#f8fafc", color: "#475569", border: "#e2e8f0",  label: "غير مؤهل", icon: HelpCircle,  headerBg: "#f1f5f9", headerColor: "#334155" },
  Lost:        { bg: "#fafafa", color: "#71717a", border: "#e4e4e7",  label: "خسارة",    icon: XCircle,     headerBg: "#f4f4f5", headerColor: "#52525b" },
};

/* ─────────────────── Main Component ─────────────────── */

export function LeadsWorkspace({
  initialLeads,
  services,
}: {
  initialLeads: LeadRow[];
  services: string[];
}) {
  const [leads, setLeads] = useState(initialLeads);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | LeadRow["status"]>("All");
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [name, setName] = useState("");
  const [service, setService] = useState(services[0] ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  
  const [reEngageTarget, setReEngageTarget] = useState<LeadRow | null>(null);

  const filtered = useMemo(() => {
    return leads.filter((lead) => {
      const searchable = [lead.name, lead.company ?? "", lead.service, lead.intent].join(" ").toLowerCase();
      return (
        searchable.includes(query.toLowerCase()) &&
        (statusFilter === "All" || lead.status === statusFilter)
      );
    });
  }, [leads, query, statusFilter]);

  const stats = useMemo(() => ({
    total:       leads.length,
    hot:         leads.filter((l) => l.status === "Hot").length,
    warm:        leads.filter((l) => l.status === "Warm").length,
    cold:        leads.filter((l) => l.status === "Cold").length,
    unqualified: leads.filter((l) => l.status === "Unqualified").length,
    lost:        leads.filter((l) => l.status === "Lost").length,
  }), [leads]);

  async function createLead() {
    if (!name.trim() || saving) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fullName: name, serviceName: service }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setLeads((cur) => [{
        id: data.lead.id, name: data.lead.fullName ?? name, company: undefined,
        channel: "WEB_CHAT", intent: data.lead.intent ?? "Manual Lead",
        score: data.lead.score ?? 20, status: "Cold", service: service || "-",
        budget: "غير محدد", timeline: "غير محدد", route: "QUALIFY",
        qualification: "UNKNOWN", stage: "NEW",
        missing: "service, customer_type, timeline",
        recommendedOffer: "-", followUpKind: "-",
        lostReason: "-", reEngagement: "-", next: "تأهيل إضافي",
      }, ...cur]);
      setName(""); setSuccess("تم إضافة العميل بنجاح");
    } catch { setError("تعذر إضافة العميل. حاول مرة أخرى."); }
    finally { setSaving(false); }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

      {/* ── Stats Row ── */}
      <StatsRow stats={stats} />

      {/* ── Toolbar ── */}
      <div style={{
        display: "flex", gap: 8, alignItems: "center",
        background: "var(--surface)", border: "1px solid var(--border)",
        borderRadius: "var(--r-lg)", padding: "10px 14px",
        boxShadow: "0 1px 3px rgba(0,0,0,0.04)", flexWrap: "wrap",
      }}>
        {/* Search */}
        <div style={{
          flex: 1, minWidth: 160,
          display: "flex", alignItems: "center", gap: 8,
          background: "var(--bg-3)", border: "1.5px solid var(--border)",
          borderRadius: 8, padding: "0 10px", height: 34,
        }}>
          <Search size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن عميل، خدمة، قناة..."
            style={{
              border: "none", outline: "none", background: "transparent",
              fontSize: 13, color: "var(--text-1)", flex: 1, fontFamily: "inherit",
            }}
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              style={{ background: "none", border: "none", cursor: "pointer", padding: 0, lineHeight: 1 }}
            >
              <XCircle size={13} style={{ color: "var(--text-3)" }} />
            </button>
          )}
        </div>

        {/* Status filter pills */}
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {(["All", ...STATUSES] as const).map((s) => {
            const active = statusFilter === s;
            const cfg = s !== "All" ? STATUS_CONFIG[s] : null;
            return (
              <button key={s} onClick={() => setStatusFilter(s as "All" | LeadRow["status"])} style={{
                padding: "3px 11px", borderRadius: 20, fontSize: 12, fontWeight: 600,
                border: `1px solid ${active ? (cfg?.border ?? "var(--accent)") : "var(--border)"}`,
                background: active ? (cfg?.bg ?? "var(--accent-dim)") : "transparent",
                color: active ? (cfg?.color ?? "var(--accent)") : "var(--text-3)",
                cursor: "pointer", fontFamily: "inherit", transition: "all 120ms",
              }}>
                {s === "All" ? "الكل" : cfg?.label}
              </button>
            );
          })}
        </div>

        {/* View toggle */}
        <div style={{
          display: "flex", background: "var(--bg-3)", border: "1px solid var(--border)",
          borderRadius: 8, overflow: "hidden", flexShrink: 0,
        }}>
          {([
            { mode: "list" as const,     Icon: LayoutList, label: "قائمة" },
            { mode: "pipeline" as const, Icon: Kanban,     label: "مراحل" },
          ]).map(({ mode, Icon, label }) => (
            <button key={mode} onClick={() => setViewMode(mode)} style={{
              display: "flex", alignItems: "center", gap: 5,
              padding: "5px 12px", fontSize: 12, fontWeight: 600, height: 34,
              border: "none", cursor: "pointer", fontFamily: "inherit", transition: "all 120ms",
              background: viewMode === mode ? "var(--surface)" : "transparent",
              color: viewMode === mode ? "var(--text-1)" : "var(--text-3)",
              boxShadow: viewMode === mode ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
            }}>
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>

        {/* Add lead */}
        <button
          onClick={() => setSidebarOpen((v) => !v)}
          style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "5px 13px", borderRadius: 8, fontSize: 12.5, fontWeight: 600,
            border: `1px solid ${sidebarOpen ? "var(--accent)" : "var(--border)"}`,
            background: sidebarOpen ? "var(--accent-dim)" : "var(--surface)",
            color: sidebarOpen ? "var(--accent)" : "var(--text-2)",
            cursor: "pointer", fontFamily: "inherit", height: 34, flexShrink: 0,
            transition: "all 130ms",
          }}
        >
          {sidebarOpen
            ? <><PanelRightClose size={14} /> إخفاء</>
            : <><PanelRightOpen size={14} /><Plus size={12} /> إضافة عميل</>
          }
        </button>
      </div>

      {/* ── Content + Sidebar ── */}
      <div style={{
        display: "grid",
        gridTemplateColumns: sidebarOpen ? "1fr 280px" : "1fr",
        gap: 12, alignItems: "start",
      }}>

        {/* Main content */}
        <div>
          {viewMode === "list"
            ? <ListView filtered={filtered} expandedId={expandedId} setExpandedId={setExpandedId} setReEngageTarget={setReEngageTarget} />
            : <PipelineView filtered={filtered} setReEngageTarget={setReEngageTarget} />
          }
        </div>

        {/* Add lead sidebar */}
        {sidebarOpen && (
          <AddLeadSidebar
            services={services}
            leads={leads}
            name={name}
            setName={setName}
            service={service}
            setService={setService}
            saving={saving}
            error={error}
            success={success}
            onClose={() => setSidebarOpen(false)}
            onSave={createLead}
          />
        )}
      </div>

      {/* مودال إعادة الاستهداف */}
      {reEngageTarget && (
        <ReEngageModal
          lead={reEngageTarget}
          onClose={() => setReEngageTarget(null)}
          onSuccess={(id) => {
            setLeads(prev => prev.map(l => l.id === id ? { ...l, status: "Cold" } : l));
            setReEngageTarget(null);
          }}
        />
      )}
    </div>
  );
}

/* ─────────────────── Stats Row ─────────────────── */

function StatsRow({ stats }: {
  stats: { total: number; hot: number; warm: number; cold: number; unqualified: number; lost: number };
}) {
  const items = [
    { label: "إجمالي العملاء", value: stats.total,       color: "var(--accent)", bg: "var(--accent-dim)",     barColor: "var(--accent)" },
    { label: "ساخنون 🔥",      value: stats.hot,         color: "#b91c1c",       bg: "#fef2f2",             barColor: "#ef4444" },
    { label: "دافئون ✨",      value: stats.warm,        color: "#b45309",       bg: "#fffbeb",             barColor: "#f59e0b" },
    { label: "باردون ❄️",      value: stats.cold,        color: "#1d4ed8",       bg: "#eff6ff",             barColor: "#3b82f6" },
    { label: "غير مؤهل",      value: stats.unqualified, color: "#475569",       bg: "#f8fafc",             barColor: "#94a3b8" },
    { label: "خسارة",         value: stats.lost,        color: "#71717a",       bg: "#fafafa",             barColor: "#a1a1aa" },
  ];

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", gap: 8 }}>
      {items.map((s) => (
        <div key={s.label} style={{
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: "var(--r-lg)", padding: "12px 14px",
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
        }}>
          <div style={{ fontSize: 10.5, color: "var(--text-3)", fontWeight: 500, marginBottom: 5 }}>{s.label}</div>
          <div style={{ fontSize: 26, fontWeight: 800, color: s.color, letterSpacing: "-0.04em", lineHeight: 1 }}>{s.value}</div>
          <div style={{ marginTop: 7, height: 3, borderRadius: 4, background: s.bg, overflow: "hidden" }}>
            <div style={{
              height: "100%", background: s.barColor, borderRadius: 4,
              width: stats.total ? `${(s.value / stats.total) * 100}%` : "0%",
              transition: "width 400ms ease",
            }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ─────────────────── List View ─────────────────── */

function ListView({
  filtered,
  expandedId,
  setExpandedId,
  setReEngageTarget,
}: {
  filtered: LeadRow[];
  expandedId: string | null;
  setExpandedId: (id: string | null) => void;
  setReEngageTarget: (lead: LeadRow) => void;
}) {
  if (!filtered.length) return <EmptyState />;

  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)",
      borderRadius: "var(--r-lg)", overflow: "hidden",
      boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
    }}>
      {/* Table header */}
      <div style={{
        display: "grid", gridTemplateColumns: "1.6fr 1fr 80px 110px 1fr 36px",
        gap: 8, padding: "9px 16px",
        background: "var(--bg-3)", borderBottom: "1px solid var(--border)",
      }}>
        {["العميل", "الخدمة", "النقاط", "الحالة", "الإجراء التالي", ""].map((h) => (
          <div key={h} style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-3)", letterSpacing: "0.05em" }}>{h}</div>
        ))}
      </div>

      {/* Rows */}
      {filtered.map((lead) => {
        const cfg = STATUS_CONFIG[lead.status];
        const expanded = expandedId === lead.id;
        return (
          <div key={lead.id} style={{ borderBottom: "1px solid var(--border)" }}>
            <div
              style={{
                display: "grid", gridTemplateColumns: "1.6fr 1fr 80px 110px 1fr 36px",
                gap: 8, padding: "11px 16px", alignItems: "center",
                background: expanded ? "var(--bg-3)" : "var(--surface)",
                transition: "background 120ms", cursor: "pointer",
              }}
              onClick={() => setExpandedId(expanded ? null : lead.id)}
            >
              {/* Name + avatar */}
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <div style={{
                  width: 32, height: 32, borderRadius: 9, flexShrink: 0,
                  background: cfg.bg, border: `1px solid ${cfg.border}`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 13, fontWeight: 700, color: cfg.color,
                }}>
                  {(lead.name ?? "؟").slice(0, 1).toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{
                    fontSize: 13.5, fontWeight: 600, color: "var(--text-1)",
                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                  }}>{lead.name}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 1 }}>
                    {lead.company ?? channelLabel(lead.channel)}
                  </div>
                </div>
              </div>

              {/* Service */}
              <div>
                <div style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>{lead.service}</div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 1 }}>{uiLabel(lead.intent)}</div>
              </div>

              {/* Score */}
              <ScoreBadge value={lead.score} />

              {/* Status badge */}
              <span style={{
                display: "inline-flex", alignItems: "center", gap: 5,
                padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 700,
                background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
                whiteSpace: "nowrap",
              }}>
                <cfg.icon size={11} />{cfg.label}
              </span>

              {/* Next action */}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ fontSize: 12.5, color: "var(--text-2)", fontWeight: 500 }}>{lead.next}</div>
                {/* زر إعادة الاستهداف */}
                {lead.status === "Lost" && (
                  <ReEngageTriggerButton onClick={(e) => { e.stopPropagation(); setReEngageTarget(lead); }} />
                )}
              </div>

              {/* Expand icon */}
              <div style={{ display: "flex", justifyContent: "center" }}>
                {expanded
                  ? <ChevronUp size={15} style={{ color: "var(--text-3)" }} />
                  : <ChevronDown size={15} style={{ color: "var(--text-3)" }} />
                }
              </div>
            </div>

            {/* Expanded details */}
            {expanded && (
              <div style={{
                padding: "14px 16px 16px",
                background: "var(--bg-3)", borderTop: "1px solid var(--border)",
              }}>
                <div style={{
                  display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8,
                }}>
                  {[
                    { label: "القناة",        value: channelLabel(lead.channel) },
                    { label: "المرحلة",       value: uiLabel(lead.stage) },
                    { label: "التأهيل",       value: uiLabel(lead.qualification) },
                    { label: "الميزانية",     value: lead.budget },
                    { label: "الجاهزية",      value: lead.timeline },
                    { label: "العرض المقترح", value: lead.recommendedOffer },
                    { label: "المتابعة",      value: lead.followUpKind },
                    { label: "سبب الخسارة",   value: lead.lostReason },
                    { label: "معلومات ناقصة", value: lead.missing },
                  ].map((info) => (
                    <div key={info.label} style={{
                      background: "var(--surface)", border: "1px solid var(--border)",
                      borderRadius: 8, padding: "8px 12px",
                    }}>
                      <div style={{ fontSize: 10.5, color: "var(--text-3)", fontWeight: 600, letterSpacing: "0.04em" }}>
                        {info.label}
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-1)", marginTop: 3 }}>
                        {info.value === "-" ? "غير محدد" : uiLabel(info.value)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────── Pipeline View ─────────────────── */

function PipelineView({ filtered, setReEngageTarget }: { filtered: LeadRow[]; setReEngageTarget: (lead: LeadRow) => void; }) {
  const byStatus = useMemo(() => {
    const map: Record<string, LeadRow[]> = {};
    for (const s of STATUSES) map[s] = [];
    for (const lead of filtered) map[lead.status]?.push(lead);
    return map;
  }, [filtered]);

  if (!filtered.length) return <EmptyState />;

  return (
    <div style={{
      display: "grid",
      gridTemplateColumns: `repeat(${STATUSES.length}, minmax(180px, 1fr))`,
      gap: 10, overflowX: "auto", paddingBottom: 4,
    }}>
      {STATUSES.map((status) => {
        const cfg = STATUS_CONFIG[status];
        const colLeads = byStatus[status] ?? [];
        return (
          <div key={status} style={{
            display: "flex", flexDirection: "column", gap: 8,
            minWidth: 180,
          }}>
            {/* Column header */}
            <div style={{
              background: cfg.headerBg, border: `1px solid ${cfg.border}`,
              borderRadius: "var(--r-lg)", padding: "10px 12px",
              display: "flex", alignItems: "center", justifyContent: "space-between",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <cfg.icon size={13} style={{ color: cfg.color }} />
                <span style={{ fontSize: 12.5, fontWeight: 700, color: cfg.headerColor }}>{cfg.label}</span>
              </div>
              <span style={{
                fontSize: 11, fontWeight: 800,
                background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
                padding: "1px 7px", borderRadius: 10,
              }}>{colLeads.length}</span>
            </div>

            {/* Cards */}
            {colLeads.map((lead) => (
              <PipelineCard key={lead.id} lead={lead} cfg={cfg} setReEngageTarget={setReEngageTarget} />
            ))}

            {colLeads.length === 0 && (
              <div style={{
                border: `1.5px dashed ${cfg.border}`, borderRadius: "var(--r-lg)",
                padding: "20px 12px", textAlign: "center",
                background: cfg.bg + "55",
              }}>
                <div style={{ fontSize: 11.5, color: cfg.color, opacity: 0.6 }}>لا يوجد</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PipelineCard({ lead, cfg, setReEngageTarget }: { lead: LeadRow; cfg: typeof STATUS_CONFIG[keyof typeof STATUS_CONFIG]; setReEngageTarget: (lead: LeadRow) => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div
      onClick={() => setOpen((v) => !v)}
      style={{
        background: "var(--surface)", border: "1px solid var(--border)",
        borderRadius: "var(--r-lg)", padding: "12px 13px",
        boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
        cursor: "pointer", transition: "box-shadow 150ms",
        borderTop: `3px solid ${cfg.color}`,
      }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "0 4px 12px rgba(0,0,0,0.10)"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "0 1px 3px rgba(0,0,0,0.05)"; }}
    >
      {/* Avatar + name */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
        <div style={{
          width: 30, height: 30, borderRadius: 8, flexShrink: 0,
          background: cfg.bg, border: `1px solid ${cfg.border}`,
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 12, fontWeight: 700, color: cfg.color,
        }}>
          {(lead.name ?? "؟").slice(0, 1).toUpperCase()}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{
            fontSize: 13, fontWeight: 700, color: "var(--text-1)",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          }}>{lead.name}</div>
          {lead.company && (
            <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 1 }}>{lead.company}</div>
          )}
        </div>
      </div>

      {/* Service */}
      <div style={{ fontSize: 11.5, color: "var(--text-2)", marginBottom: 8, fontWeight: 500 }}>
        {lead.service}
      </div>

      {/* Score + channel */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <ScoreBadge value={lead.score} size="sm" />
        <span style={{
          fontSize: 10.5, color: "var(--text-3)", fontWeight: 500,
          background: "var(--bg-3)", padding: "2px 7px", borderRadius: 6,
          border: "1px solid var(--border)",
        }}>
          {channelLabel(lead.channel)}
        </span>
      </div>

      {/* Expanded details */}
      {open && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {[
              { icon: Clock,      label: "الإجراء", value: lead.next },
              { icon: TrendingUp, label: "التأهيل", value: uiLabel(lead.qualification) },
              { icon: ArrowLeft,  label: "الميزانية", value: lead.budget },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label} style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                <Icon size={11} style={{ color: "var(--text-3)", marginTop: 2, flexShrink: 0 }} />
                <div>
                  <span style={{ fontSize: 10.5, color: "var(--text-3)", display: "block" }}>{label}</span>
                  <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-1)" }}>
                    {value === "-" ? "غير محدد" : value}
                  </span>
                </div>
              </div>
            ))}
            
            {/* إضافة الزر داخل كرت الـ Pipeline للعملاء الخاسرين */}
            {lead.status === "Lost" && (
              <div style={{ marginTop: 4 }}>
                <ReEngageTriggerButton onClick={(e) => { e.stopPropagation(); setReEngageTarget(lead); }} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Expand toggle */}
      <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
        {open
          ? <ChevronUp size={13} style={{ color: "var(--text-3)" }} />
          : <ChevronDown size={13} style={{ color: "var(--text-3)" }} />
        }
      </div>
    </div>
  );
}

/* ─────────────────── Add Lead Sidebar ─────────────────── */

function AddLeadSidebar({
  services, leads, name, setName, service, setService,
  saving, error, success, onClose, onSave,
}: {
  services: string[];
  leads: LeadRow[];
  name: string; setName: (v: string) => void;
  service: string; setService: (v: string) => void;
  saving: boolean; error: string; success: string;
  onClose: () => void; onSave: () => void;
}) {
  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)",
      borderRadius: "var(--r-lg)", overflow: "hidden",
      boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
      animation: "fadeUp 0.18s ease both",
    }}>
      {/* Header */}
      <div style={{
        padding: "12px 14px", borderBottom: "1px solid var(--border)",
        background: "var(--bg-3)",
        display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>إضافة عميل سريع</div>
          <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 1 }}>من اتصال أو رسالة خارجية</div>
        </div>
        <button onClick={onClose} style={{
          width: 26, height: 26, borderRadius: 6,
          background: "var(--surface)", border: "1px solid var(--border)",
          display: "flex", alignItems: "center", justifyContent: "center",
          cursor: "pointer",
        }}>
          <XCircle size={13} style={{ color: "var(--text-3)" }} />
        </button>
      </div>

      <div style={{ padding: "14px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          {/* Name */}
          <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)" }}>اسم العميل</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") onSave(); }}
              placeholder="مثال: محمد سالم"
              style={{
                border: "1.5px solid var(--border)", borderRadius: 8,
                padding: "8px 12px", fontSize: 13,
                color: "var(--text-1)", background: "var(--surface)",
                outline: "none", fontFamily: "inherit", transition: "border-color 140ms",
              }}
              onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = "var(--accent)"; }}
              onBlur={(e) => { (e.target as HTMLInputElement).style.borderColor = "var(--border)"; }}
            />
          </label>

          {/* Service */}
          <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)" }}>الخدمة</span>
            <select
              value={service}
              onChange={(e) => setService(e.target.value)}
              style={{
                border: "1.5px solid var(--border)", borderRadius: 8,
                padding: "8px 12px", fontSize: 13,
                color: "var(--text-1)", background: "var(--surface)",
                outline: "none", fontFamily: "inherit",
              }}
            >
              {services.length
                ? services.map((s) => <option key={s}>{s}</option>)
                : <option value="">لا توجد خدمات</option>
              }
            </select>
          </label>

          {/* Save button */}
          <button
            onClick={onSave}
            disabled={saving || !name.trim()}
            className="btn-primary"
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
              height: 38, borderRadius: 8, fontSize: 13.5, fontWeight: 700,
              opacity: saving || !name.trim() ? 0.6 : 1,
              cursor: saving || !name.trim() ? "not-allowed" : "pointer",
            }}
          >
            <Plus size={15} />
            {saving ? "جاري الإضافة..." : "إضافة عميل"}
          </button>

          {success && (
            <div style={{ padding: "7px 12px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", fontSize: 12.5, color: "#15803d", fontWeight: 600 }}>
              ✓ {success}
            </div>
          )}
          {error && (
            <div style={{ padding: "7px 12px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca", fontSize: 12.5, color: "#b91c1c", fontWeight: 600 }}>
              ✕ {error}
            </div>
          )}
        </div>

        {/* Quick summary */}
        <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", marginBottom: 9, letterSpacing: "0.05em", textTransform: "uppercase" }}>
            ملخص سريع
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {STATUSES.map((s) => {
              const cfg = STATUS_CONFIG[s];
              const count = leads.filter((l) => l.status === s).length;
              return (
                <div key={s} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <cfg.icon size={12} style={{ color: cfg.color }} />
                    <span style={{ fontSize: 12.5, color: "var(--text-2)" }}>{cfg.label}</span>
                  </div>
                  <span style={{
                    fontSize: 12, fontWeight: 700, padding: "1px 8px", borderRadius: 10,
                    background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
                  }}>{count}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────── Empty State ─────────────────── */

function EmptyState() {
  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)",
      borderRadius: "var(--r-lg)", padding: "48px 24px", textAlign: "center",
      boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
    }}>
      <div style={{
        width: 52, height: 52, borderRadius: 14,
        background: "var(--accent-dim)",
        display: "flex", alignItems: "center", justifyContent: "center",
        margin: "0 auto 12px",
      }}>
        <UserPlus size={22} style={{ color: "var(--accent)" }} />
      </div>
      <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", marginBottom: 5 }}>لا يوجد عملاء</div>
      <div style={{ fontSize: 13, color: "var(--text-3)", maxWidth: 320, lineHeight: 1.6, margin: "0 auto" }}>
        اضغط <strong>إضافة عميل</strong> في الأعلى أو جرّب محادثة الموقع.
      </div>
    </div>
  );
}

/* ─────────────────── Score Badge ─────────────────── */

function ScoreBadge({ value, size = "md" }: { value: number; size?: "sm" | "md" }) {
  const color  = value >= 70 ? "#15803d" : value >= 40 ? "#b45309" : "#1d4ed8";
  const bg     = value >= 70 ? "#f0fdf4"  : value >= 40 ? "#fffbeb"  : "#eff6ff";
  const border = value >= 70 ? "#bbf7d0"  : value >= 40 ? "#fde68a"  : "#bfdbfe";
  return (
    <span style={{
      display: "inline-block", minWidth: size === "sm" ? 32 : 40, textAlign: "center",
      padding: size === "sm" ? "2px 7px" : "3px 10px",
      borderRadius: 20, fontSize: size === "sm" ? 11.5 : 12.5, fontWeight: 800,
      background: bg, color, border: `1px solid ${border}`, letterSpacing: "-0.02em",
    }}>
      {value}
    </span>
  );
}