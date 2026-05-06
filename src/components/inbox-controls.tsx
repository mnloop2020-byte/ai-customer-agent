"use client";

import type React from "react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, CheckCheck, PhoneForwarded, RotateCcw, Send, Trash2 } from "lucide-react";

type ConversationAction = "close" | "escalate" | "reopen" | "reopen_ai";

export function InboxReplyForm({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, startTransition] = useTransition();

  async function submitReply(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanBody = body.trim();
    if (!cleanBody || pending) return;

    setError("");
    setSuccess("");

    const response = await fetch("/api/inbox/reply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, body: cleanBody }),
    });

    if (!response.ok) {
      setError("تعذر إرسال الرد. حاول مرة أخرى.");
      return;
    }

    setBody("");
    setSuccess("تم إرسال الرد");
    startTransition(() => router.refresh());
  }

  return (
    <form onSubmit={submitReply} className="space-y-2">
      <p className="text-xs leading-5 text-slate-500">
        هذا الرد يُرسل باسم المندوب للعميل. إذا أردت اختبار رد المساعد التلقائي استخدم صفحة محادثة الموقع.
      </p>
      <div className="flex gap-2">
        <input
          value={body}
          onChange={(event) => setBody(event.target.value)}
          className="field-shell h-11 min-w-0 flex-1 rounded-md px-3 text-sm outline-none"
          placeholder="اكتب رد المندوب للعميل هنا"
        />
        <button
          type="submit"
          disabled={pending || !body.trim()}
          className="btn-primary inline-flex h-11 items-center gap-2 rounded-md px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Send size={17} aria-hidden="true" />
          الرد على العميل
        </button>
      </div>
      {success ? <p className="text-xs font-medium text-emerald-600">{success}</p> : null}
      {error ? <p className="text-xs font-medium text-red-600">{error}</p> : null}
    </form>
  );
}

export function ConversationActionButton({ action, conversationId }: { action: ConversationAction; conversationId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const labels: Record<ConversationAction, string> = {
    close: "إغلاق المحادثة",
    escalate: "تحويل لمندوب",
    reopen: "إعادة فتح",
    reopen_ai: "إعادة للذكاء الاصطناعي",
  };
  const icons: Record<ConversationAction, React.ReactNode> = {
    close: <CheckCheck size={17} aria-hidden="true" />,
    escalate: <PhoneForwarded size={17} aria-hidden="true" />,
    reopen: <RotateCcw size={17} aria-hidden="true" />,
    reopen_ai: <Bot size={17} aria-hidden="true" />,
  };

  async function runAction() {
    if (pending) return;

    const response = await fetch("/api/inbox/status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, action }),
    });

    if (response.ok) {
      startTransition(() => router.refresh());
    }
  }

  return (
    <button
      onClick={runAction}
      disabled={pending}
      className={`inline-flex h-11 items-center gap-2 rounded-md px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 ${
        action === "escalate" ? "btn-primary" : "btn-secondary"
      }`}
    >
      {icons[action]}
      {labels[action]}
    </button>
  );
}

export function DeleteConversationButton({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [showMenu, setShowMenu] = useState(false);

  async function handleDelete(type: "hide" | "permanent") {
    setShowMenu(false);

    if (type === "permanent") {
      const confirmed = window.confirm("هل أنت متأكد من حذف المحادثة نهائيا؟ لا يمكن التراجع.");
      if (!confirmed) return;
    }

    const response = await fetch("/api/inbox/delete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ conversationId, type }),
    });

    if (response.ok) {
      startTransition(() => router.refresh());
    }
  }

  return (
    <div style={{ position: "relative" }}>
      <button
        onClick={() => setShowMenu((value) => !value)}
        disabled={pending}
        className="btn-secondary inline-flex h-11 items-center gap-2 rounded-md px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
        style={{ color: "#ef4444", borderColor: "#fecaca" }}
      >
        <Trash2 size={17} aria-hidden="true" />
        حذف
      </button>
      {showMenu ? (
        <>
          <div
            onClick={() => setShowMenu(false)}
            style={{ position: "fixed", inset: 0, zIndex: 40 }}
          />
          <div
            style={{
              position: "absolute",
              top: "110%",
              left: 0,
              background: "#fff",
              border: "1px solid #e4e7ed",
              borderRadius: 10,
              boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
              zIndex: 50,
              minWidth: 200,
              overflow: "hidden",
            }}
          >
            <button
              onClick={() => handleDelete("hide")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "10px 14px",
                fontSize: 13,
                color: "#3d4451",
                background: "none",
                border: "none",
                cursor: "pointer",
                textAlign: "right",
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              إخفاء من القائمة
            </button>
            <div style={{ height: 1, background: "#e4e7ed" }} />
            <button
              onClick={() => handleDelete("permanent")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "10px 14px",
                fontSize: 13,
                color: "#ef4444",
                background: "none",
                border: "none",
                cursor: "pointer",
                textAlign: "right",
              }}
            >
              <Trash2 size={14} aria-hidden="true" />
              حذف نهائي من قاعدة البيانات
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
