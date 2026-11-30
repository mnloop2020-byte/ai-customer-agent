"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import type { ContactDetail } from "@/modules/crm/contacts";
import { openLeadAction, setLeadStatusAction, updateLeadAction } from "@/modules/crm/actions";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { LeadStatusChip } from "@/shared/ui/crm/lead-status-chip";
import { Section } from "./section";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Lead = NonNullable<ContactDetail["lead"]>;
type Mode = "view" | "open" | "edit" | "lost";

const isOpen = (lead: Lead | null) => lead !== null && (lead.status === "NEW" || lead.status === "QUALIFIED");

/** "2026-12-31" for <input type="date">, or "" */
function dateInput(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : "";
}

function numberOrNull(value: FormDataEntryValue | null): number | null {
  const text = String(value ?? "").trim();
  return text === "" ? null : Number(text);
}

/** Current interest (mockup "الاهتمام الحالي"): open one, edit it, mark it won or lost (with a reason). */
export function LeadCard({ contactId, lead, timeZone }: { contactId: string; lead: Lead | null; timeZone: string }) {
  const t = useTranslations("customer");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [mode, setMode] = useState<Mode>("view");
  const open = isOpen(lead);
  const back = () => setMode("view");

  const money = (lead: Lead) =>
    lead.valueAmount
      ? format.number(Number(lead.valueAmount), { style: "currency", currency: lead.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 })
      : null;

  function onOpen(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = numberOrNull(form.get("value"));
    run(() => openLeadAction(contactId, { title: String(form.get("title") ?? ""), valueAmount: value ?? undefined }), back);
  }

  function onEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) return;
    const form = new FormData(event.currentTarget);
    const close = String(form.get("expectedCloseAt") ?? "");
    run(
      () =>
        updateLeadAction(lead.id, {
          title: String(form.get("title") ?? ""),
          valueAmount: numberOrNull(form.get("value")),
          expectedCloseAt: close ? new Date(`${close}T00:00:00Z`) : null,
        }),
      back,
    );
  }

  function onLost(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    run(() => setLeadStatusAction(lead.id, "LOST", reason), back);
  }

  const formButtons = (label: string) => (
    <div className="flex gap-2">
      <Button type="submit" className="h-8 px-4" disabled={pending}>
        {label}
      </Button>
      <Button type="button" variant="ghost" className="h-8" onClick={back}>
        {t("cancel")}
      </Button>
    </div>
  );

  if (mode === "open" || (mode === "edit" && lead)) {
    const editing = mode === "edit" && lead;
    return (
      <Section title={t("lead.title")}>
        <form onSubmit={editing ? onEdit : onOpen} className="grid gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("lead.name")}
            <Input name="title" required maxLength={120} defaultValue={editing ? lead.title : ""} className="h-9 bg-white text-sm text-foreground" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              {t("lead.value")}
              <Input
                name="value"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                dir="ltr"
                defaultValue={editing ? (lead.valueAmount ?? "") : ""}
                className="h-9 bg-white text-sm text-foreground"
              />
            </label>
            {editing && (
              <label className="grid gap-1 text-xs text-muted-foreground">
                {t("lead.expectedCloseLabel")}
                <Input name="expectedCloseAt" type="date" dir="ltr" defaultValue={dateInput(lead.expectedCloseAt)} className="h-9 bg-white text-sm text-foreground" />
              </label>
            )}
          </div>
          {formButtons(editing ? t("save") : t("lead.open"))}
        </form>
      </Section>
    );
  }

  if (mode === "lost" && lead) {
    return (
      <Section title={t("lead.title")}>
        <form onSubmit={onLost} className="grid gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("lead.lostReason")}
            <Input name="reason" required maxLength={300} autoFocus className="h-9 bg-white text-sm text-foreground" />
          </label>
          {formButtons(t("lead.confirmLost"))}
        </form>
      </Section>
    );
  }

  return (
    <Section
      title={t("lead.title")}
      action={
        open ? (
          <Button variant="ghost" className="h-7 text-muted-foreground" onClick={() => setMode("edit")}>
            {t("edit")}
          </Button>
        ) : undefined
      }
    >
      {lead ? (
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[15px] font-bold">
              <bdi>{lead.title}</bdi>
            </span>
            <LeadStatusChip status={lead.status} />
          </div>
          <div className="mt-1 text-[22px] font-bold tabular-nums">{money(lead) ?? <span className="text-base font-normal text-muted-foreground">{t("lead.noValue")}</span>}</div>
          {open && lead.expectedCloseAt && (
            <p className="text-[11.5px] text-muted-foreground">
              {t("lead.expectedClose", { date: format.dateTime(lead.expectedCloseAt, { dateStyle: "medium", timeZone: "UTC" }) })}
            </p>
          )}
          {!open && lead.closedAt && (
            <p className="text-[11.5px] text-muted-foreground">
              {t("lead.closedOn", { date: format.dateTime(lead.closedAt, { dateStyle: "medium", timeZone }) })}
              {lead.lostReason && <> · {t("lead.lostBecause", { reason: lead.lostReason })}</>}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("lead.none")}</p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {open && lead ? (
          <>
            {lead.status === "NEW" && (
              <Button variant="outline" className="h-8 bg-white" disabled={pending} onClick={() => run(() => setLeadStatusAction(lead.id, "QUALIFIED"))}>
                {t("lead.qualify")}
              </Button>
            )}
            <Button className="h-8 bg-success hover:bg-success/85" disabled={pending} onClick={() => run(() => setLeadStatusAction(lead.id, "CONVERTED"))}>
              ✓ {t("lead.won")}
            </Button>
            <Button variant="outline" className="h-8 bg-white" disabled={pending} onClick={() => setMode("lost")}>
              ✗ {t("lead.lost")}
            </Button>
          </>
        ) : (
          <Button variant="outline" className="h-8 bg-white" onClick={() => setMode("open")}>
            + {lead ? t("lead.openNew") : t("lead.open")}
          </Button>
        )}
      </div>
    </Section>
  );
}
