import { MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";

/** /inbox with no conversation open: the pane invites choosing one (on a phone only the list shows). */
export default async function InboxPage() {
  const t = await getTranslations("inbox");
  return (
    <div className="grid h-full place-items-center bg-[#f7f8fb] px-6">
      <div className="grid max-w-sm justify-items-center gap-3 text-center">
        <span className="grid size-16 place-items-center rounded-3xl bg-night text-dawn shadow-[0_12px_28px_-12px_rgba(18,26,58,0.6)]" aria-hidden>
          <MessageCircle className="size-7" strokeWidth={1.7} />
        </span>
        <h2 className="text-xl font-semibold">{t("pickTitle")}</h2>
        <p className="text-sm leading-7 text-muted-foreground">{t("pickBody")}</p>
      </div>
    </div>
  );
}
