import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { getAgentSettings } from "@/modules/agent/settings";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { AgentToggle } from "./agent-toggle";
import { Playground } from "./playground";
import { ProfileForm } from "./profile-form";

/** The agent's settings: on/off (owner only), the business description and "Try the agent" (hours: /settings/hours). */
export default async function AgentSettingsPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const settings = await getAgentSettings(requestHeaders);
  const t = await getTranslations("agentSettings");
  const isOwner = ctx.role === "owner";

  return (
    <div className="grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>

      <section className="grid gap-3 rounded-2xl border border-black/7 bg-white p-5">
        {isOwner ? (
          <AgentToggle
            enabled={settings.enabled}
            configured={settings.configured}
            scheduled={settings.scheduled}
            activeItemCount={settings.activeItemCount}
          />
        ) : (
          <div className="grid gap-1">
            <p className="text-sm font-medium">{settings.enabled ? t("enabledOn") : t("enabledOff")}</p>
            <p className="text-xs text-muted-foreground">{t("ownerOnly")}</p>
          </div>
        )}
        {!settings.configured && <p className="rounded-lg bg-attention/10 px-3 py-2 text-xs text-ink-2">{t("notConfigured")}</p>}
        {!settings.enabled && !settings.scheduled && (
          <p className="rounded-lg bg-attention/10 px-3 py-2 text-xs text-ink-2">{t("scheduleRequired")}</p>
        )}
        {settings.activeItemCount === 0 && <p className="rounded-lg bg-attention/10 px-3 py-2 text-xs text-ink-2">{t("emptyCatalog")}</p>}
      </section>

      <ProfileForm
        part="description"
        businessDescription={settings.businessDescription}
        openingHours={settings.openingHours}
        alwaysOpen={settings.alwaysOpen}
        agentEnabled={settings.enabled}
      />

      <Playground configured={settings.configured} />
    </div>
  );
}
