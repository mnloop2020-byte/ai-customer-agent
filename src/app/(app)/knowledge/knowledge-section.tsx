"use client";

import { Archive, Pencil, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import type { KnowledgeKind } from "@/generated/prisma/client";
import { archiveKnowledgeItemAction } from "@/modules/agent/actions";
import type { KnowledgeItemView } from "@/modules/agent/knowledge";
import { Button } from "@/shared/ui/components/button";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";
import { ItemForm } from "./item-form";

/** One catalog section (services, branches, policies or FAQ): list, add, edit inline, archive. */
export function KnowledgeSection({ kind, items }: { kind: KnowledgeKind; items: KnowledgeItemView[] }) {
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

  return (
    <section aria-labelledby={headingId} className="grid gap-3 rounded-xl border border-black/7 bg-white/70 p-5">
      <div className="flex items-center gap-3">
        <h2 id={headingId} className="flex-1 text-base font-semibold">
          {t(`sections.${kind}`)} <span className="text-sm font-normal text-muted-foreground">({items.length})</span>
        </h2>
        {open !== "new" && (
          <Button type="button" variant="outline" className="h-8 bg-white px-3" onClick={() => setOpen("new")}>
            <Plus aria-hidden />
            {t("add")}
          </Button>
        )}
      </div>

      {open === "new" && <ItemForm kind={kind} onDone={() => setOpen(null)} />}

      {items.length === 0 && open !== "new" ? (
        <p className="text-sm text-muted-foreground">{t(`empty.${kind}`)}</p>
      ) : (
        <ul className="grid divide-y divide-black/5">
          {items.map((item) =>
            open === item.id ? (
              <li key={item.id} className="py-3">
                <ItemForm kind={kind} item={item} onDone={() => setOpen(null)} />
              </li>
            ) : (
              <li key={item.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">
                    <bdi>{item.title}</bdi>
                    {kind === "SERVICE" && <span className="ms-2 text-sm font-normal text-ink-2">{price(item)}</span>}
                  </p>
                  {item.body && (
                    <p className="mt-0.5 line-clamp-3 text-[13px] whitespace-pre-line text-muted-foreground">
                      <bdi>{item.body}</bdi>
                    </p>
                  )}
                </div>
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
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
