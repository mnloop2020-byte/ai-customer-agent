"use client";

import { useMemo, useState } from "react";
import { Plus, Search, UserPlus, ChevronDown, ChevronUp, Flame, Thermometer, Snowflake, HelpCircle, XCircle, PanelRightClose, PanelRightOpen } from "lucide-react";
import { channelLabel, uiLabel } from "@/lib/ui-labels";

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

const statuses: Array<"Hot" | "Warm" | "Cold" | "Unqualified" | "Lost"> = ["Hot", "Warm", "Cold", "Unqualified", "Lost"];

const STATUS_CONFIG = {
  Hot:         { bg: "#fef2f2", color: "#b91c1c", border: "#fecaca", label: "ساخن",      icon: Flame },
  Warm:        { bg: "#fffbeb", color: "#b45309", border: "#fde68a", label: "دافئ",      icon: Thermometer },
  Cold:        { bg: "#eff6ff", color: "#1d4ed8", border: "#bfdbfe", label: "بارد",      icon: Snowflake },
  Unqualified: { bg: "#f8fafc", color: "#475569", border: "#e2e8f0", label: "غير مؤهل", icon: HelpCircle },
  Lost:        { bg: "#fafafa", color: "#71717a", border: "#e4e4e7", label: "خسارة",    icon: XCircle },
};

export function LeadsWorkspace({ initialLeads, services }: { initialLeads: LeadRow[]; services: string[] }) {
  const [leads, setLeads] = useState(initialLeads);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | LeadRow["status"]>("All");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [name, setName] = useState("");
  const [service, setService] = useState(services[0] ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const filtered = useMemo(() => {
    return leads.filter((lead) => {
      const searchable = [lead.name, lead.company ?? "", lead.service, lead.intent].join(" ").toLowerCase();
      return searchable.includes(query.toLowerCase()) && (statusFilter === "All" || lead.status === statusFilter);
    });
  }, [leads, query, statusFilter]);

  const stats = useMemo(() => ({
    total: leads.length,
    hot:  leads.filter((l) => l.status === "Hot").length,
    warm: leads.filter((l) => l.status === "Warm").length,
    cold: leads.filter((l) => l.status === "Cold").length,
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

      {/* Stats row */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10 }}>
        {[
          { label: "إجمالي العملاء", value: stats.total, color: "var(--accent)", bg: "var(--accent-dim)" },
          { label: "عملاء ساخنون",   value: stats.hot,   color: "#b91c1c",       bg: "#fef2f2" },
          { label: "عملاء دافئون",   value: stats.warm,  color: "#b45309",       bg: "#fffbeb" },
          { label: "عملاء باردون",   value: stats.cold,  color: "#1d4ed8",       bg: "#eff6ff" },
        ].map((s) => (
          <div key={s.label} style={{
            background: "var(--surface)", border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)", padding: "14px 16px",
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
          }}>
            <div style={{ fontSize: 11.5, color: "var(--text-3)", fontWeight: 500, marginBottom: 6 }}>{s.label}</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: s.color, letterSpacing: "-0.04em", lineHeight: 1 }}>{s.value}</div>
            <div style={{ marginTop: 8, height: 3, borderRadius: 4, background: s.bg, overflow: "hidden" }}>
              <div style={{
                height: "100%", background: s.color, borderRadius: 4,
                width: stats.total ? `${(s.value / stats.total) * 100}%` : "0%",
                transition: "width 400ms ease",
              }} />
            </div>
          </div>
        ))}
      </div>

      {/* Main layout */}
      <div style={{
        display: "grid",
        gridTemplateColumns: sidebarOpen ? "1fr 280px" : "1fr",
        gap: 12, alignItems: "start",
      }}>

        {/* Table card */}
        <div style={{
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: "var(--r-lg)", overflow: "hidden",
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
        }}>
          {/* Toolbar */}
          <div style={{
            display: "flex", gap: 8, padding: "10px 14px",
            borderBottom: "1px solid var(--border)", background: "var(--bg-3)",
            flexWrap: "wrap", alignItems: "center",
          }}>
            {/* Search */}
            <div style={{
              flex: 1, minWidth: 140,
              display: "flex", alignItems: "center", gap: 8,
              background: "var(--surface)", border: "1.5px solid var(--border)",
              borderRadius: 8, padding: "0 10px", height: 34,
            }}>
              <Search size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث عن عميل..."
                style={{
                  border: "none", outline: "none", background: "transparent",
                  fontSize: 13, color: "var(--text-1)", flex: 1, fontFamily: "inherit",
                }}
              />
            </div>

            {/* Filter pills */}
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {["All", ...statuses].map((s) => {
                const active = statusFilter === s;
                const cfg = s !== "All" ? STATUS_CONFIG[s as LeadRow["status"]] : null;
                return (
                  <button key={s} onClick={() => setStatusFilter(s as LeadRow["status"])} style={{
                    padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 600,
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

            {/* Toggle sidebar */}
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              style={{
                display: "flex", alignItems: "center", gap: 6,
                padding: "5px 12px", borderRadius: 8, fontSize: 12.5, fontWeight: 600,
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

          {/* Table header */}
          {filtered.length > 0 && (
            <div style={{
              display: "grid", gridTemplateColumns: "1.4fr 1fr 80px 100px 1fr 36px",
              gap: 8, padding: "8px 16px",
              background: "var(--bg-3)", borderBottom: "1px solid var(--border)",
            }}>
              {["العميل", "الخدمة", "النقاط", "الحالة", "الإجراء التالي", ""].map((h) => (
                <div key={h} style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-3)", letterSpacing: "0.05em", textTransform: "uppercase" }}>{h}</div>
              ))}
            </div>
          )}

          {/* Rows */}
          {filtered.length ? (
            <div>
              {filtered.map((lead) => {
                const cfg = STATUS_CONFIG[lead.status];
                const expanded = expandedId === lead.id;
                return (
                  <div key={lead.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <div
                      style={{
                        display: "grid", gridTemplateColumns: "1.4fr 1fr 80px 100px 1fr 36px",
                        gap: 8, padding: "11px 16px", alignItems: "center",
                        background: expanded ? "var(--bg-3)" : "var(--surface)",
                        transition: "background 120ms", cursor: "pointer",
                      }}
                      onClick={() => setExpandedId(expanded ? null : lead.id)}
                    >
                      <div>
                        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-1)" }}>{lead.name}</div>
                        <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 1 }}>{lead.company ?? channelLabel(lead.channel)}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 13, color: "var(--text-2)", fontWeight: 500 }}>{lead.service}</div>
                        <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 1 }}>{uiLabel(lead.intent)}</div>
                      </div>
                      <ScoreBadge value={lead.score} />
                      <span style={{
                        display: "inline-flex", alignItems: "center", gap: 5,
                        padding: "3px 10px", borderRadius: 20, fontSize: 12, fontWeight: 700,
                        background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
                      }}>
                        <cfg.icon size={11} />{cfg.label}
                      </span>
                      <div style={{ fontSize: 12.5, color: "var(--text-2)", fontWeight: 500 }}>{lead.next}</div>
                      <div style={{ display: "flex", justifyContent: "center" }}>
                        {expanded ? <ChevronUp size={15} style={{ color: "var(--text-3)" }} /> : <ChevronDown size={15} style={{ color: "var(--text-3)" }} />}
                      </div>
                    </div>

                    {expanded && (
                      <div style={{
                        padding: "12px 16px 14px", background: "var(--bg-3)",
                        borderTop: "1px solid var(--border)",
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
                            <div style={{ fontSize: 10.5, color: "var(--text-3)", fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase" }}>{info.label}</div>
                            <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-1)", marginTop: 3 }}>
                              {info.value === "-" ? "غير محدد" : uiLabel(info.value)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "48px 24px", textAlign: "center" }}>
              <div style={{
                width: 52, height: 52, borderRadius: 14, background: "var(--accent-dim)",
                display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 12,
              }}>
                <UserPlus size={22} style={{ color: "var(--accent)" }} />
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-1)", marginBottom: 5 }}>لا يوجد عملاء</div>
              <div style={{ fontSize: 13, color: "var(--text-3)", maxWidth: 320, lineHeight: 1.6 }}>
                        اضغط إضافة عميل في الأعلى أو جرّب محادثة الموقع.
              </div>
            </div>
          )}
        </div>

        {/* Add lead sidebar */}
        {sidebarOpen && (
          <div style={{
            background: "var(--surface)", border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)", overflow: "hidden",
            boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
            animation: "fadeUp 0.18s ease both",
          }}>
            <div style={{
              padding: "12px 14px", borderBottom: "1px solid var(--border)",
              background: "var(--bg-3)",
              display: "flex", alignItems: "center", justifyContent: "space-between",
            }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>إضافة عميل سريع</div>
                <div style={{ fontSize: 11.5, color: "var(--text-3)", marginTop: 1 }}>من اتصال أو رسالة خارجية</div>
              </div>
              <button
                onClick={() => setSidebarOpen(false)}
                style={{
                  width: 26, height: 26, borderRadius: 6,
                  background: "var(--surface)", border: "1px solid var(--border)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <XCircle size={13} style={{ color: "var(--text-3)" }} />
              </button>
            </div>

            <div style={{ padding: "14px" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)" }}>اسم العميل</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") createLead(); }}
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
                    {services.length ? services.map((s) => <option key={s}>{s}</option>) : <option value="">لا توجد خدمات</option>}
                  </select>
                </label>

                <button
                  onClick={createLead}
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

              {/* Quick stats */}
              <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-3)", marginBottom: 9, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  ملخص سريع
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {statuses.map((s) => {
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
        )}
      </div>
    </div>
  );
}

function ScoreBadge({ value }: { value: number }) {
  const color  = value >= 70 ? "#15803d" : value >= 40 ? "#b45309" : "#1d4ed8";
  const bg     = value >= 70 ? "#f0fdf4"  : value >= 40 ? "#fffbeb"  : "#eff6ff";
  const border = value >= 70 ? "#bbf7d0"  : value >= 40 ? "#fde68a"  : "#bfdbfe";
  return (
    <span style={{
      display: "inline-block", minWidth: 40, textAlign: "center",
      padding: "3px 10px", borderRadius: 20, fontSize: 12.5, fontWeight: 800,
      background: bg, color, border: `1px solid ${border}`, letterSpacing: "-0.02em",
    }}>
      {value}
    </span>
  );
}