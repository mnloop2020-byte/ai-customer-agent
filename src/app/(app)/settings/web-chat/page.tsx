import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { getWebChatSettings } from "@/modules/messaging/web-chat-settings";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { CopyLink, WebChatToggle } from "./web-chat-toggle";

/** Website chat settings: the owner turns it on or off; everyone sees and copies the public link. */
export default async function WebChatSettingsPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const settings = await getWebChatSettings(requestHeaders);
  const t = await getTranslations("webChatSettings");
  const isOwner = ctx.role === "owner";

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>

      <section className="grid gap-5 rounded-xl border border-black/7 bg-white/70 p-5">
        {isOwner ? (
          <WebChatToggle enabled={settings.enabled} />
        ) : (
          <div className="grid gap-1">
            <p className="text-sm font-medium">{settings.enabled ? t("enabledOn") : t("enabledOff")}</p>
            <p className="text-xs text-muted-foreground">{t("ownerOnly")}</p>
          </div>
        )}
        <CopyLink url={settings.url} />
      </section>
    </div>
  );
}
