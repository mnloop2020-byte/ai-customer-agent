import { SearchX } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

/** Not-found inside the app (e.g. /appointments in a workspace whose business type has no appointments). */
export default async function AppNotFound() {
  const t = await getTranslations("notFound");
  return (
    <section className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-black/5 text-ink-2" aria-hidden>
        <SearchX className="size-6" strokeWidth={1.8} />
      </span>
      <h1 className="text-lg font-semibold">{t("title")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("body")}</p>
      <Link href="/" className="text-sm font-medium text-primary hover:underline">
        {t("back")}
      </Link>
    </section>
  );
}
