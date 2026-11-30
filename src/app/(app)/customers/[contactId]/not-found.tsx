import { UserX } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** Unknown id, or another workspace's customer: shown the same way, revealing nothing. */
export default async function CustomerNotFound() {
  const t = await getTranslations("customer");
  return (
    <section className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-black/5 text-ink-2" aria-hidden>
        <UserX className="size-6" strokeWidth={1.8} />
      </span>
      <h1 className="text-lg font-semibold">{t("notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("notFoundBody")}</p>
      <Link href="/customers" className="text-sm font-medium text-primary hover:underline">
        {t("backToList")}
      </Link>
    </section>
  );
}
