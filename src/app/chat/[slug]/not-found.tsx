import { MessageCircleOff } from "lucide-react";
import { getTranslations } from "next-intl/server";

/** Unknown workspace or Web Chat turned off: the same screen for both. */
export default async function ChatNotFound() {
  const t = await getTranslations("webChat");
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-black/5 text-ink-2" aria-hidden>
        <MessageCircleOff className="size-6" strokeWidth={1.8} />
      </span>
      <h1 className="text-lg font-semibold">{t("notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("notFoundBody")}</p>
    </main>
  );
}
