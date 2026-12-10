"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addClosureAction, deleteClosureAction } from "@/modules/agent/actions";
import type { ClosureView } from "@/modules/agent/closures";
import { Button } from "@/shared/ui/components/button";
import { ClosuresList } from "./closures-list";

const input =
  "h-9 w-full rounded-lg border border-input bg-white px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * Holidays (Part 4c), owner and staff: the list and a form to add one. The server checks every rule (dates,
 * 31 days, not over, 50 at most) and the page re-renders with the new list after each change.
 */
export function ClosuresCard({ closures }: { closures: ClosureView[] }) {
  const t = useTranslations();
  const [form, setForm] = useState({ name: "", startDate: "", endDate: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  function add(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await addClosureAction(form);
      if (result.ok) {
        setForm({ name: "", startDate: "", endDate: "", note: "" });
        toast.success(t("agentSettings.holidays.added"));
      } else if (result.code === "VALIDATION") setError(t("agentSettings.holidays.invalid"));
      else if (result.code === "CONFLICT") setError(t("agentSettings.holidays.full"));
      else toast.error(t(`errors.${result.code}`));
    });
  }

  function remove(id: string) {
    if (!window.confirm(t("agentSettings.holidays.confirmDelete"))) return;
    startTransition(async () => {
      const result = await deleteClosureAction(id);
      if (result.ok) toast.success(t("agentSettings.holidays.deleted"));
      else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <section className="grid gap-4 rounded-xl border border-black/7 bg-white/70 p-5">
      <div>
        <h2 className="text-base font-semibold">{t("agentSettings.holidays.title")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("agentSettings.holidays.hint")}</p>
      </div>

      <ClosuresList closures={closures} onDelete={remove} pending={pending} />

      <form onSubmit={add} className="grid gap-3 border-t border-black/5 pt-4">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("agentSettings.holidays.name")}</span>
          <input
            value={form.name}
            onChange={set("name")}
            maxLength={60}
            required
            placeholder={t("agentSettings.holidays.namePlaceholder")}
            className={input}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("agentSettings.holidays.from")}</span>
            <input type="date" value={form.startDate} onChange={set("startDate")} required className={input} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{t("agentSettings.holidays.to")}</span>
            <input type="date" value={form.endDate} min={form.startDate || undefined} onChange={set("endDate")} required className={input} />
          </label>
        </div>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("agentSettings.holidays.note")}</span>
          <input value={form.note} onChange={set("note")} maxLength={200} className={input} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div>
          <Button type="submit" className="h-9 px-5" disabled={pending}>
            {t("agentSettings.holidays.add")}
          </Button>
        </div>
      </form>
    </section>
  );
}
