"use client";

import { RotateCcw, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { tryAgentAction } from "@/modules/agent/actions";
import type { TryAgentResult } from "@/modules/agent/playground";
import { Button } from "@/shared/ui/components/button";
import { cn } from "@/shared/ui/cn";

type Entry = { role: "customer"; body: string } | { role: "agent"; body: string; result: TryAgentResult };

/** The server accepts up to 10 messages per try, the last one from the customer. */
const MAX_MESSAGES = 10;

const isolate = (text: string) => `⁨${text}⁩`;

/**
 * A temporary chat with the agent, kept only in this browser tab (the server stores nothing). Each reply
 * shows what happened in plain words, the catalog items it used and the number the guard blocked.
 */
export function Playground({ configured }: { configured: boolean }) {
  const t = useTranslations();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, startTransition] = useTransition();
  const full = entries.length + 1 > MAX_MESSAGES;

  function send(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || full) return;
    const history = [...entries.map((e) => ({ role: e.role, body: e.body })), { role: "customer" as const, body }];
    startTransition(async () => {
      const result = await tryAgentAction(history);
      if (!result.ok) {
        toast.error(t(`errors.${result.code}`));
        return;
      }
      setEntries((prev) => [...prev, { role: "customer", body }, { role: "agent", body: result.value.reply, result: result.value }]);
      setDraft("");
    });
  }

  return (
    <section className="grid gap-4 rounded-xl border border-black/7 bg-white/70 p-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{t("agentSettings.tryTitle")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("agentSettings.tryHint")}</p>
        </div>
        {entries.length > 0 && (
          <Button type="button" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setEntries([])} disabled={pending}>
            <RotateCcw aria-hidden />
            {t("agentSettings.tryStartOver")}
          </Button>
        )}
      </div>

      {!configured ? (
        <p className="rounded-lg bg-attention/10 px-3 py-2 text-xs text-ink-2">{t("agentSettings.notConfigured")}</p>
      ) : (
        <>
          <ol className="grid gap-3" aria-live="polite">
            {entries.length === 0 && <li className="text-sm text-muted-foreground">{t("agentSettings.tryEmpty")}</li>}
            {entries.map((entry, i) => (
              <li key={i} className={cn("grid max-w-[85%] gap-1", entry.role === "customer" ? "justify-self-end" : "justify-self-start")}>
                <span className="text-xs text-muted-foreground">
                  {entry.role === "customer" ? t("agentSettings.you") : t("agentSettings.agent")}
                </span>
                <p
                  className={cn(
                    "rounded-xl px-3 py-2 text-sm whitespace-pre-wrap",
                    entry.role === "customer" ? "bg-primary text-primary-foreground" : "border border-black/7 bg-white",
                  )}
                >
                  <bdi>{entry.body}</bdi>
                </p>
                {entry.role === "agent" && (
                  <div className="grid gap-0.5 text-xs text-muted-foreground">
                    <span className={cn(entry.result.outcome !== "ANSWERED" && "font-medium text-ink-2")}>
                      {t(`agentSettings.outcome.${entry.result.outcome}`)}
                    </span>
                    {entry.result.sources.length > 0 && (
                      <span>{t("agentSettings.sources", { titles: entry.result.sources.map(isolate).join(" · ") })}</span>
                    )}
                    {entry.result.blockedNumber && (
                      <span>{t("agentSettings.blocked", { number: isolate(entry.result.blockedNumber) })}</span>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ol>

          {full ? (
            <p className="text-sm text-muted-foreground">{t("agentSettings.tryLimit")}</p>
          ) : (
            <form onSubmit={send} className="flex items-center gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={2000}
                placeholder={t("agentSettings.tryPlaceholder")}
                aria-label={t("agentSettings.tryPlaceholder")}
                className="h-9 min-w-0 flex-1 rounded-lg border border-black/10 bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <Button type="submit" className="h-9" disabled={pending || !draft.trim()}>
                <Send aria-hidden className="rtl:-scale-x-100" />
                {t("agentSettings.trySend")}
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
