import { MessageCircleQuestion } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { KnowledgeKind } from "@/generated/prisma/client";
import { listKnowledgeItems } from "@/modules/agent/knowledge";
import { countOpenUnanswered } from "@/modules/agent/unanswered";
import { cn } from "@/shared/ui/cn";
import { KnowledgeSection } from "./knowledge-section";

const KINDS: KnowledgeKind[] = ["SERVICE", "BRANCH", "POLICY", "FAQ"];

/** The business catalog the agent answers from (owner and staff edit it), in four sections. */
export default async function KnowledgePage() {
  const requestHeaders = await headers();
  const [items, openCount, t] = await Promise.all([
    listKnowledgeItems(requestHeaders),
    countOpenUnanswered(requestHeaders),
    getTranslations("knowledge"),
  ]);

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-5 sm:px-6.5">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Link
          href="/knowledge/unanswered"
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:bg-black/5",
            openCount > 0 ? "border-attention/30 bg-attention-soft text-attention" : "border-black/10 bg-white text-ink-2",
          )}
        >
          <MessageCircleQuestion aria-hidden className="size-4" />
          {t("unansweredLink", { count: openCount })}
        </Link>
      </header>

      {KINDS.map((kind) => (
        <KnowledgeSection key={kind} kind={kind} items={items.filter((i) => i.kind === kind)} />
      ))}
    </div>
  );
}
