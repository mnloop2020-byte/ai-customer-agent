import { MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";

/** /inbox with no conversation open: the pane invites choosing one (on a phone only the list shows). */
export default async function InboxPage() {
  const t = await getTranslations("inbox");
  return (
    <div className="grid h-full place-items-center bg-white/20 px-6">
      <div className="grid max-w-sm justify-items-center gap-3 text-center">
        <span className="grid size-14 place-items-center rounded-2xl bg-accent text-primary" aria-hidden>
          <MessageCircle className="size-7" strokeWidth={1.7} />
        </span>
        <h2 className="text-lg font-semibold">{t("pickTitle")}</h2>
        <p className="text-sm leading-7 text-muted-foreground">{t("pickBody")}</p>
      </div>
    </div>
  );
}
