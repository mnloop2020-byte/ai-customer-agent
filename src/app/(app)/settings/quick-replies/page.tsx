import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { listQuickReplies, MAX_QUICK_REPLIES } from "@/modules/inbox/quick-replies";
import { QuickRepliesList } from "./quick-reply-form";

/** Saved replies staff insert with "/" in the inbox. Owner and staff both manage them. */
export default async function QuickRepliesSettingsPage() {
  const replies = await listQuickReplies(await headers());
  const t = await getTranslations("quickReplies");

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle", { max: MAX_QUICK_REPLIES })}</p>
      </header>
      <QuickRepliesList replies={replies.map((r) => ({ id: r.id, title: r.title, body: r.body }))} max={MAX_QUICK_REPLIES} />
    </div>
  );
}
