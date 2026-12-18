"use client";

import { useTranslations } from "next-intl";
import type { TryAgentResult, WouldRecord } from "@/modules/agent/playground";
import { TEMPLATES, type FactField } from "@/modules/crm/templates";
import { cn } from "@/shared/ui/cn";

const isolate = (text: string) => `⁨${text}⁩`;

/** Every template's fact fields by key, to show a choice with its label. */
const FIELDS = new Map<string, FactField>(Object.values(TEMPLATES).flatMap((t) => t.fields.map((f) => [f.key, f] as const)));

/**
 * One agent reply in "Try the agent": the bubble, then what happened in plain words, the catalog items it used
 * and the number the guard blocked. Out of hours a note says the bubble is what a customer would get now.
 * Below it, what a live conversation would record (nothing is stored here); still shown under a closed text.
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
      {result.wouldRecord && <WouldRecordBox records={result.wouldRecord} />}
    </>
  );
}

function WouldRecordBox({ records }: { records: WouldRecord }) {
  const t = useTranslations();
  const value = (key: string, v: string | number) =>
    FIELDS.get(key)?.kind === "choice" ? t(`facts.choices.${v}` as "facts.choices.other") : String(v); // digits stay Latin
  const draft = records.appointmentDraft;
  return (
    <div className="grid gap-0.5 rounded-lg bg-black/3 px-3 py-2 text-xs text-muted-foreground">
      <span className="font-medium text-ink-2">{t("agentSettings.wouldRecord")}</span>
      {Object.entries(records.facts ?? {}).map(([key, v]) => (
        <span key={key}>
          {t(`facts.${key}` as "facts.need")}: <bdi>{value(key, v)}</bdi>
        </span>
      ))}
      {draft && (
        <span>
          {t("agentSettings.wouldRecordRequest", {
            details: [draft.service, draft.preferredTime, ...(draft.phone ? [draft.phone] : [])].map(isolate).join(" · "),
          })}
        </span>
      )}
      {records.appointmentConfirmed && <span>{t("agentSettings.wouldRecordConfirm")}</span>}
      {records.summary && <span>{t("agentSettings.wouldRecordSummary", { summary: isolate(records.summary) })}</span>}
    </div>
  );
}
