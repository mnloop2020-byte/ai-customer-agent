"use client";

import { useTranslations } from "next-intl";
import type { TryAgentResult } from "@/modules/agent/playground";
import { cn } from "@/shared/ui/cn";

const isolate = (text: string) => `⁨${text}⁩`;

/**
 * One agent reply in "Try the agent": the bubble, then what happened in plain words, the catalog items it used
 * and the number the guard blocked. Out of hours a note says the bubble is what a customer would get now.
 */
export function AgentEntry({ body, result }: { body: string; result: TryAgentResult }) {
  const t = useTranslations();
  return (
    <>
      {result.closedNow && <span className="text-xs font-medium text-attention">{t("agentReplies.closedPreview")}</span>}
      <p className="rounded-xl border border-black/7 bg-white px-3 py-2 text-sm whitespace-pre-wrap">
        <bdi>{body}</bdi>
      </p>
      <div className="grid gap-0.5 text-xs text-muted-foreground">
        <span className={cn(result.outcome !== "ANSWERED" && "font-medium text-ink-2")}>{t(`agentSettings.outcome.${result.outcome}`)}</span>
        {result.sources.length > 0 && <span>{t("agentSettings.sources", { titles: result.sources.map(isolate).join(" · ") })}</span>}
        {result.blockedNumber && <span>{t("agentSettings.blocked", { number: isolate(result.blockedNumber) })}</span>}
      </div>
    </>
  );
}
