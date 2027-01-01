"use client";

import { Archive, Pencil, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import type { KnowledgeKind } from "@/generated/prisma/client";
import { archiveKnowledgeItemAction } from "@/modules/agent/actions";
import type { KnowledgeItemView } from "@/modules/agent/knowledge";
import { cn } from "@/shared/ui/cn";
import { Button } from "@/shared/ui/components/button";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";
import { ItemForm } from "./item-form";

/** One catalog section (services, branches, policies or FAQ): list, add, edit inline, archive. */
export function KnowledgeSection({
  kind,
  items,
  defaultCurrency,
}: {
  kind: KnowledgeKind;
  items: KnowledgeItemView[];
  defaultCurrency: string;
}) {
  const t = useTranslations("knowledge");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  // null = no form; "new" = adding; an id = editing that item.
  const [open, setOpen] = useState<string | null>(null);
  const headingId = `knowledge-${kind}`;

  function archive(item: KnowledgeItemView) {
    if (!window.confirm(t("confirmArchive"))) return;
    run(() => archiveKnowledgeItemAction(item.id), () => toast.success(t("archived")));
  }

  function price(item: KnowledgeItemView) {
    if (!item.price) return kind === "SERVICE" ? t("noPrice") : null;
    const amount = format.number(Number(item.price.amount), {
      style: "currency",
      currency: item.price.currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    return item.price.from ? t("priceFromShort", { price: amount }) : amount;
  }

  const addButton = (
    <Button
      type="button"
      className="h-9 rounded-xl bg-night px-3.5 text-night-ink hover:bg-night/90"
      onClick={() => setOpen("new")}
    >
      <Plus aria-hidden />
      {t(`addKind.${kind}`)}
    </Button>
  );

  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <div className="flex items-center gap-3">
        <h2 id={headingId} className="sr-only">
          {t(`sections.${kind}`)}
        </h2>
        <div className="flex-1" />
        {open !== "new" && items.length > 0 && addButton}
      </div>

      {open === "new" && (
        <div className="rounded-2xl border border-black/7 bg-white p-4">
          <ItemForm kind={kind} defaultCurrency={defaultCurrency} onDone={() => setOpen(null)} />
        </div>
      )}

      {items.length === 0 && open !== "new" ? (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-black/12 px-4 py-4">
          <p className="flex-1 text-sm text-muted-foreground">{t(`empty.${kind}`)}</p>
          {addButton}
        </div>
      ) : (
        <ul className="grid gap-1 rounded-2xl border border-black/7 bg-white p-1.5">
          {items.map((item) =>
            open === item.id ? (
              <li key={item.id} className="rounded-xl bg-canvas/60 p-3">
                <ItemForm kind={kind} defaultCurrency={defaultCurrency} item={item} onDone={() => setOpen(null)} />
              </li>
            ) : (
              <li key={item.id} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-canvas">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">
                    <bdi>{item.title}</bdi>
                  </p>
                  {item.body && (
                    <p className="mt-0.5 line-clamp-2 text-[13px] leading-6 whitespace-pre-line text-muted-foreground">
                      <bdi>{item.body}</bdi>
                    </p>
                  )}
                </div>
                {kind === "SERVICE" && (
                  <span
                    className={cn(
                      "shrink-0 rounded-lg px-2.5 py-1 text-sm tabular-nums",
                      item.price ? "bg-canvas font-semibold text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {price(item)}
                  </span>
                )}
                <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t("edit")} title={t("edit")} onClick={() => setOpen(item.id)}>
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={t("archive")}
                    title={t("archive")}
                    disabled={pending}
                    onClick={() => archive(item)}
                  >
                    <Archive aria-hidden />
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
