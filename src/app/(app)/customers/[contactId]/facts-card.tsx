"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { updateLeadDetailsAction } from "@/modules/crm/actions";
import type { FactField } from "@/modules/crm/templates";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { cn } from "@/shared/ui/cn";
import { Section } from "./section";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Fact = { value: string | number; source: "STAFF" | "AGENT"; by?: string; at: string };

type Props = {
  fields: readonly FactField[];
  details: Record<string, Fact>;
  leadId: string | null; // facts belong to the current lead
  currency: string | null;
  memberNames: Record<string, string>;
  timeZone: string;
};

/** "What we know" (template fields) with where each fact came from: ✦ the agent, ✎ a staff member. */
export function FactsCard({ fields, details, leadId, currency, memberNames, timeZone }: Props) {
  const t = useTranslations();
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [editing, setEditing] = useState(false);

  const shown = (field: FactField, fact: Fact) => {
    if (field.kind === "choice") return t(`facts.choices.${fact.value}`);
    if (field.kind === "money" && currency) return format.number(Number(fact.value), { style: "currency", currency, minimumFractionDigits: 0 });
    return String(fact.value);
  };

  function onSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!leadId) return;
    const form = new FormData(event.currentTarget);
    const changes: Record<string, string | number | null> = {};
    for (const field of fields) {
      const raw = String(form.get(field.key) ?? "").trim();
      const value = raw === "" ? null : field.kind === "money" ? Number(raw) : raw;
      const before = details[field.key]?.value ?? null;
      if (value !== before) changes[field.key] = value; // send only what changed, so agent facts keep their source
    }
    if (Object.keys(changes).length === 0) return setEditing(false);
    run(() => updateLeadDetailsAction(leadId, changes), () => setEditing(false));
  }

  const input = "h-9 bg-white text-sm text-foreground";
  return (
    <Section
      title={t("customer.facts.title")}
      action={
        leadId && !editing ? (
          <Button variant="ghost" className="h-7 text-muted-foreground" onClick={() => setEditing(true)}>
            {t("customer.edit")}
          </Button>
        ) : undefined
      }
    >
      {!leadId ? (
        <p className="text-sm text-muted-foreground">{t("customer.facts.needLead")}</p>
      ) : editing ? (
        <form onSubmit={onSave} className="grid gap-3">
          {fields.map((field) => {
            const current = details[field.key]?.value;
            const label = t(`facts.${field.key}`);
            return (
              <label key={field.key} className="grid gap-1 text-xs text-muted-foreground">
                {label}
                {field.kind === "choice" ? (
                  <select
                    name={field.key}
                    defaultValue={current === undefined ? "" : String(current)}
                    className="h-9 rounded-lg border border-input bg-white px-2.5 text-sm text-foreground"
                  >
                    <option value="">{t("customer.facts.choose")}</option>
                    {field.choices.map((choice) => (
                      <option key={choice} value={choice}>
                        {t(`facts.choices.${choice}`)}
                      </option>
                    ))}
                  </select>
                ) : field.kind === "money" ? (
                  <Input name={field.key} type="number" min={0} step="0.01" dir="ltr" defaultValue={current ?? ""} className={input} />
                ) : (
                  <Input name={field.key} maxLength={200} defaultValue={current ?? ""} className={input} />
                )}
              </label>
            );
          })}
          <div className="flex gap-2">
            <Button type="submit" className="h-8 px-4" disabled={pending}>
              {t("customer.save")}
            </Button>
            <Button type="button" variant="ghost" className="h-8" onClick={() => setEditing(false)}>
              {t("customer.cancel")}
            </Button>
          </div>
        </form>
      ) : Object.keys(details).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("customer.facts.empty")}</p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4.5 gap-y-2 text-[12.5px]">
          {fields
            .filter((field) => details[field.key])
            .map((field) => {
              const fact = details[field.key];
              const date = format.dateTime(new Date(fact.at), { day: "numeric", month: "short", timeZone });
              return (
                <div key={field.key} className="contents">
                  <dt className="text-muted-foreground">{t(`facts.${field.key}`)}</dt>
                  <dd>
                    <bdi>{shown(field, fact)}</bdi>
                    <div className={cn("text-[11px]", fact.source === "AGENT" ? "text-primary" : "text-muted-foreground")}>
                      {fact.source === "AGENT"
                        ? t("customer.facts.fromAgent", { date })
                        : t("customer.facts.byStaff", { name: (fact.by && memberNames[fact.by]) || t("customer.facts.team"), date })}
                    </div>
                  </dd>
                </div>
              );
            })}
        </dl>
      )}
    </Section>
  );
}
