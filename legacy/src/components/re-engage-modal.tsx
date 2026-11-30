/**
 * ═══════════════════════════════════════════════════════════════
 * PATCH لـ leads-workspace.tsx
 *
 * أضف هذه المكونات داخل الملف الموجود:
 * 
 * 1. استيراد useCallback, useState إن لم تكن موجودة
 * 2. أضف دالة ReEngageModal
 * 3. في مكان عرض زر الـ actions لكل صف، أضف زر "إعادة استهداف"
 *    عند status === "Lost"
 * ═══════════════════════════════════════════════════════════════
 */

"use client";

import { useState, useCallback } from "react";

/* ── نوع صف الـ Lead (مطابق لـ page.tsx) ── */
type LeadRow = {
  id: string;
  name: string;
  status: "Hot" | "Warm" | "Cold" | "Lost" | "Unqualified";
  lostReason: string;
  reEngagement: string;
  // ... بقية الحقول
  [key: string]: unknown;
};

/* ══════════════════════════════════════════════════════════════
   مودال إعادة الاستهداف
   أضف هذا المكون في leads-workspace.tsx
   ══════════════════════════════════════════════════════════════ */
export function ReEngageModal({
  lead,
  onClose,
  onSuccess,
}: {
  lead: LeadRow;
  onClose: () => void;
  onSuccess: (leadId: string) => void;
}) {
  const [messageType, setMessageType] = useState<
    "check_in" | "discount_offer" | "new_service"
  >("check_in");
  const [daysFromNow, setDaysFromNow] = useState(3);
  const [note, setNote]               = useState("");
  const [loading, setLoading]         = useState(false);
  const [done, setDone]               = useState(false);
  const [preview, setPreview]         = useState("");

  const messageLabels = {
    check_in:       "متابعة ودية — الأنسب للغالبية",
    discount_offer: "عرض خاص — عند وجود تخفيض",
    new_service:    "خدمة جديدة — عند إطلاق خدمة",
  };

  const handleSubmit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/leads/${lead.id}/re-engage`, {
        method:  "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ daysFromNow, messageType, note: note || undefined }),
      });

      if (!res.ok) throw new Error("فشل الإرسال");

      const data = (await res.json()) as { message: string };
      setPreview(data.message);
      setDone(true);
      setTimeout(() => {
        onSuccess(lead.id);
        onClose();
      }, 2500);
    } catch {
      alert("حدث خطأ. حاول مرة أخرى.");
    } finally {
      setLoading(false);
    }
  }, [lead.id, daysFromNow, messageType, note, onSuccess, onClose]);

  return (
    /* Backdrop */
    <div
      style={{
        position:        "fixed",
        inset:           0,
        background:      "rgba(0,0,0,0.45)",
        backdropFilter:  "blur(4px)",
        zIndex:          1000,
        display:         "flex",
        alignItems:      "center",
        justifyContent:  "center",
        padding:         "16px",
        animation:       "fadeIn 180ms ease both",
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <style>{`
        @keyframes fadeIn  { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(20px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
      `}</style>

      <div
        style={{
          background:   "#fff",
          borderRadius: "18px",
          width:        "min(500px, 100%)",
          boxShadow:    "0 24px 64px rgba(0,0,0,0.18)",
          overflow:     "hidden",
          animation:    "slideUp 240ms cubic-bezier(0.16,1,0.3,1) both",
        }}
      >
        {/* Header */}
        <div
          style={{
            background:  "linear-gradient(135deg, #1e3a8a 0%, #2563eb 100%)",
            padding:     "20px 24px",
            display:     "flex",
            alignItems:  "center",
            justifyContent: "space-between",
          }}
        >
          <div>
            <div style={{ color: "#fff", fontWeight: 800, fontSize: 16 }}>
              🔁 إعادة استهداف العميل
            </div>
            <div style={{ color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 3 }}>
              {lead.name}
              {lead.lostReason !== "-" && ` · سبب الخسارة: ${lead.lostReason}`}
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background:   "rgba(255,255,255,0.15)",
              border:       "none",
              borderRadius: "8px",
              width:        "32px",
              height:       "32px",
              cursor:       "pointer",
              color:        "#fff",
              fontSize:     "18px",
              display:      "flex",
              alignItems:   "center",
              justifyContent: "center",
            }}
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: "24px" }}>
          {done ? (
            /* نجاح */
            <div style={{ textAlign: "center", padding: "12px 0" }}>
              <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
              <div style={{ fontWeight: 700, fontSize: 16, color: "#0d1117", marginBottom: 8 }}>
                تم جدولة المتابعة بنجاح!
              </div>
              <div
                style={{
                  background:   "#f0fdf4",
                  border:       "1px solid #bbf7d0",
                  borderRadius: "12px",
                  padding:      "12px 16px",
                  fontSize:     "13px",
                  color:        "#15803d",
                  textAlign:    "right",
                  lineHeight:   1.6,
                }}
              >
                {preview}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>

              {/* نوع الرسالة */}
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: "#3d4451", display: "block", marginBottom: 8 }}>
                  نوع رسالة إعادة الاستهداف
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(Object.entries(messageLabels) as [typeof messageType, string][]).map(([type, label]) => (
                    <label
                      key={type}
                      style={{
                        display:      "flex",
                        alignItems:   "center",
                        gap:          10,
                        padding:      "10px 14px",
                        borderRadius: "10px",
                        border:       `1.5px solid ${messageType === type ? "#2563eb" : "#e4e7ed"}`,
                        background:   messageType === type ? "#eff6ff" : "#fff",
                        cursor:       "pointer",
                        transition:   "border-color 130ms, background 130ms",
                      }}
                    >
                      <input
                        type="radio"
                        name="messageType"
                        value={type}
                        checked={messageType === type}
                        onChange={() => setMessageType(type)}
                        style={{ accentColor: "#2563eb" }}
                      />
                      <span style={{ fontSize: 13, color: "#0d1117" }}>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* توقيت المتابعة */}
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: "#3d4451", display: "block", marginBottom: 8 }}>
                  موعد المتابعة: بعد <strong style={{ color: "#2563eb" }}>{daysFromNow}</strong> {daysFromNow === 0 ? "فوراً" : "أيام"}
                </label>
                <input
                  type="range"
                  min={0}
                  max={14}
                  value={daysFromNow}
                  onChange={(e) => setDaysFromNow(Number(e.target.value))}
                  style={{ width: "100%", accentColor: "#2563eb" }}
                />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#7c8494", marginTop: 4 }}>
                  <span>الآن</span>
                  <span>أسبوع</span>
                  <span>أسبوعان</span>
                </div>
              </div>

              {/* ملاحظة اختيارية */}
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: "#3d4451", display: "block", marginBottom: 6 }}>
                  ملاحظة إضافية (اختياري)
                </label>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="مثلاً: عرض خاص نهاية الشهر..."
                  rows={2}
                  style={{
                    width:        "100%",
                    border:       "1.5px solid #e4e7ed",
                    borderRadius: "10px",
                    padding:      "9px 12px",
                    fontSize:     "13px",
                    fontFamily:   "inherit",
                    resize:       "none",
                    outline:      "none",
                    transition:   "border-color 140ms",
                    direction:    "rtl",
                  }}
                  onFocus={(e) => { e.target.style.borderColor = "#2563eb"; }}
                  onBlur={(e)  => { e.target.style.borderColor = "#e4e7ed"; }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {!done && (
          <div
            style={{
              padding:        "16px 24px",
              borderTop:      "1px solid #e4e7ed",
              display:        "flex",
              gap:            10,
              justifyContent: "flex-end",
            }}
          >
            <button
              onClick={onClose}
              style={{
                background:   "transparent",
                border:       "1.5px solid #e4e7ed",
                borderRadius: "9px",
                padding:      "9px 18px",
                fontSize:     "13px",
                fontWeight:   600,
                cursor:       "pointer",
                fontFamily:   "inherit",
                color:        "#3d4451",
              }}
            >
              إلغاء
            </button>
            <button
              onClick={handleSubmit}
              disabled={loading}
              style={{
                background:   loading ? "#93c5fd" : "#2563eb",
                color:        "#fff",
                border:       "none",
                borderRadius: "9px",
                padding:      "9px 22px",
                fontSize:     "13px",
                fontWeight:   700,
                cursor:       loading ? "not-allowed" : "pointer",
                fontFamily:   "inherit",
                transition:   "background 130ms",
                display:      "flex",
                alignItems:   "center",
                gap:          8,
              }}
            >
              {loading ? (
                <>
                  <span style={{ display: "inline-block", width: 14, height: 14, border: "2px solid rgba(255,255,255,0.4)", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
                  جاري الجدولة...
                </>
              ) : (
                "🔁 جدولة إعادة الاستهداف"
              )}
            </button>
          </div>
        )}
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   زر "إعادة استهداف" — أضفه في صف العميل Lost في leads-workspace
   
   كيفية الإضافة في leads-workspace.tsx الموجود:
   
   1. في أعلى الملف أضف:
      import { ReEngageModal } from "./re-engage-modal"; 
      // أو ضع المكون مباشرة في نفس الملف
   
   2. أضف state في مكوّن LeadsWorkspace:
      const [reEngageTarget, setReEngageTarget] = useState<LeadRow | null>(null);
   
   3. في صف كل عميل، بعد زر "عرض"، أضف:
      {row.status === "Lost" && (
        <ReEngageTriggerButton onClick={() => setReEngageTarget(row)} />
      )}
   
   4. في نهاية JSX أضف:
      {reEngageTarget && (
        <ReEngageModal
          lead={reEngageTarget}
          onClose={() => setReEngageTarget(null)}
          onSuccess={(id) => {
            // حدّث الصف محلياً: Lost → Cold
            setLeads(prev => prev.map(l => l.id === id ? { ...l, status: "Cold" } : l));
            setReEngageTarget(null);
          }}
        />
      )}
   ══════════════════════════════════════════════════════════════ */

/* زر صغير يستخدم في صف العميل */
export function ReEngageTriggerButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="إعادة استهداف هذا العميل"
      style={{
        background:   "transparent",
        border:       "1.5px solid #fecaca",
        borderRadius: "8px",
        padding:      "5px 10px",
        fontSize:     "12px",
        fontWeight:   600,
        color:        "#b91c1c",
        cursor:       "pointer",
        fontFamily:   "inherit",
        display:      "flex",
        alignItems:   "center",
        gap:          5,
        whiteSpace:   "nowrap",
        transition:   "background 130ms, border-color 130ms, color 130ms",
      }}
      onMouseEnter={(e) => {
        const b = e.currentTarget;
        b.style.background   = "#fef2f2";
        b.style.borderColor  = "#f87171";
      }}
      onMouseLeave={(e) => {
        const b = e.currentTarget;
        b.style.background   = "transparent";
        b.style.borderColor  = "#fecaca";
      }}
    >
      🔁 إعادة استهداف
    </button>
  );
}