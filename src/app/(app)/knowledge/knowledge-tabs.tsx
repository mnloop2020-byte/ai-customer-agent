"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import type { KnowledgeKind } from "@/generated/prisma/client";
import type { KnowledgeItemView } from "@/modules/agent/knowledge";
import { cn } from "@/shared/ui/cn";
import { KnowledgeSection } from "./knowledge-section";

const KINDS: KnowledgeKind[] = ["SERVICE", "FAQ", "BRANCH", "POLICY"];

/** The four catalog sections as tabs (arrow keys move between them), each with its item count. */
export function KnowledgeTabs({ items, defaultCurrency }: { items: KnowledgeItemView[]; defaultCurrency: string }) {
  const t = useTranslations("knowledge");
  const format = useFormatter();
  const [active, setActive] = useState<KnowledgeKind>("SERVICE");
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: React.KeyboardEvent, index: number) {
    const rtl = document.documentElement.dir === "rtl";
    const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[event.key];
    const next = event.key === "Home" ? 0 : event.key === "End" ? KINDS.length - 1 : step !== undefined ? (index + step + KINDS.length) % KINDS.length : null;
    if (next === null) return;
    event.preventDefault();
    setActive(KINDS[next]);
    tabs.current[next]?.focus();
  }

  return (
    <div className="grid gap-4">
      <div role="tablist" aria-label={t("sectionsLabel")} className="flex flex-wrap gap-1 rounded-2xl bg-canvas p-1">
        {KINDS.map((kind, index) => {
          const selected = kind === active;
          const count = items.filter((i) => i.kind === kind).length;
          return (
            <button
              key={kind}
              ref={(el) => {
                tabs.current[index] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${kind}`}
              aria-selected={selected}
              aria-controls={`panel-${kind}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(kind)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                selected ? "bg-white font-semibold text-foreground shadow-sm" : "text-ink-2 hover:text-foreground",
              )}
            >
              {t(`sections.${kind}`)}
              <span
                className={cn(
                  "min-w-6 rounded-full px-1.5 text-xs leading-5 tabular-nums",
                  selected ? "bg-night text-night-ink" : "bg-black/6",
                )}
              >
                {format.number(count)}
              </span>
            </button>
          );
        })}
      </div>

      {KINDS.map((kind) => (
        <div key={kind} role="tabpanel" id={`panel-${kind}`} aria-labelledby={`tab-${kind}`} hidden={kind !== active}>
          <KnowledgeSection kind={kind} items={items.filter((i) => i.kind === kind)} defaultCurrency={defaultCurrency} />
        </div>
      ))}
    </div>
  );
}
