"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import type { KnowledgeKind } from "@/generated/prisma/client";
import { createKnowledgeItemAction, updateKnowledgeItemAction } from "@/modules/agent/actions";
import type { KnowledgeItemInput, KnowledgeItemView } from "@/modules/agent/knowledge";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";

const textarea =
  "min-h-20 w-full resize-y rounded-[10px] border border-input bg-white px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * "١٬٢٥٠٫٥" → "1250.5": owners may type Arabic-Indic digits; the module accepts ASCII only.
 * "," and "٬" are thousands separators ("1,500" is 1500, never 1.5); "٫" and "." are the decimal mark.
 */
function asciiAmount(value: string): string {
  return value
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,٬\s]/g, "")
    .replace(/٫/g, ".");
}

/** Add or edit one item. The module validates; VALIDATION and the 300-item limit are explained in the form. */
export function ItemForm({ kind, item, onDone }: { kind: KnowledgeKind; item?: KnowledgeItemView; onDone: () => void }) {
  const t = useTranslations();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = asciiAmount(String(form.get("amount") ?? ""));
    const input: KnowledgeItemInput = {
      kind,
      title: String(form.get("title") ?? ""),
      body: String(form.get("body") ?? ""),
      ...(kind === "SERVICE" && amount
        ? {
            price: {
              amount,
              currency: String(form.get("currency") ?? "SAR").trim().toUpperCase() || "SAR",
              from: form.get("from") === "on",
            },
          }
        : {}),
    };
    setError(null);
    startTransition(async () => {
      const result = item ? await updateKnowledgeItemAction(item.id, input) : await createKnowledgeItemAction(input);
      if (result.ok) {
        toast.success(t("knowledge.saved"));
        onDone();
      } else if (result.code === "VALIDATION") setError(t("knowledge.invalid"));
      else if (result.code === "CONFLICT") setError(t("knowledge.limit"));
      else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-black/7 bg-white p-4">
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          {t(`knowledge.titleLabel.${kind}`)}
        </label>
        <Input id={`${id}-title`} name="title" required maxLength={200} defaultValue={item?.title} autoFocus className="h-9 bg-white" />
      </div>

      {kind === "SERVICE" && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-amount`} className="text-sm font-medium">
              {t("knowledge.price")}
            </label>
            <Input
              id={`${id}-amount`}
              name="amount"
              inputMode="decimal"
              dir="ltr"
              maxLength={11}
              defaultValue={item?.price?.amount}
              className="h-9 w-32 bg-white tabular-nums"
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-currency`} className="text-sm font-medium">
              {t("knowledge.currency")}
            </label>
            <Input
              id={`${id}-currency`}
              name="currency"
              dir="ltr"
              maxLength={3}
              defaultValue={item?.price?.currency ?? "SAR"}
              className="h-9 w-20 bg-white uppercase"
            />
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <input type="checkbox" name="from" defaultChecked={item?.price?.from} className="size-4 accent-primary" />
            {t("knowledge.priceFrom")}
          </label>
        </div>
      )}

      <div className="grid gap-1.5">
        <label htmlFor={`${id}-body`} className="text-sm font-medium">
          {t(`knowledge.bodyLabel.${kind}`)}
        </label>
        <textarea
          id={`${id}-body`}
          name="body"
          required={kind !== "SERVICE"}
          maxLength={1000}
          defaultValue={item?.body ?? ""}
          className={textarea}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="h-9 px-5" disabled={pending}>
          {t("knowledge.save")}
        </Button>
        <Button type="button" variant="ghost" className="h-9" onClick={onDone}>
          {t("knowledge.cancel")}
        </Button>
      </div>
    </form>
  );
}
