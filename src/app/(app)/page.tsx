import { Inbox } from "lucide-react";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { listMyWorkspaces } from "@/modules/workspaces/switch";

/** Dashboard placeholder until the Inbox (Part 4). Honest empty state — no fake charts or numbers. */
export default async function DashboardPage() {
  const t = await getTranslations("dashboard");
  const workspaces = await listMyWorkspaces(await headers());
  const workspaceName = workspaces.find((w) => w.active)?.name ?? "";

  return (
    <section className="flex h-full min-h-[70dvh] flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-accent text-primary" aria-hidden>
        <Inbox className="size-6" strokeWidth={1.8} />
      </span>
      <h1 className="text-xl font-semibold text-foreground">
        {/* <bdi> isolates the name's direction (an Arabic name inside an English sentence and vice versa). */}
        {t.rich("welcome", { workspaceName, name: (chunks) => <bdi>{chunks}</bdi> })}
      </h1>
      <p className="max-w-md text-sm leading-7 text-muted-foreground">{t("empty")}</p>
    </section>
  );
}
