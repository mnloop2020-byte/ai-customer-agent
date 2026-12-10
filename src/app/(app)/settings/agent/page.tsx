import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { listClosures } from "@/modules/agent/closures";
import { getAgentSettings } from "@/modules/agent/settings";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { AgentToggle } from "./agent-toggle";
import { ClosuresCard } from "./closures-card";
import { Playground } from "./playground";
import { ProfileForm } from "./profile-form";

/** The agent's settings: on/off (owner only), the business profile and hours, holidays, and "Try the agent". */
export default async function AgentSettingsPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const [settings, closures] = await Promise.all([getAgentSettings(requestHeaders), listClosures(requestHeaders)]);
  const t = await getTranslations("agentSettings");
  const isOwner = ctx.role === "owner";

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>

      <section className="grid gap-3 rounded-xl border border-black/7 bg-white/70 p-5">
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
        businessDescription={settings.businessDescription}
        openingHours={settings.openingHours}
        alwaysOpen={settings.alwaysOpen}
        agentEnabled={settings.enabled}
      />

      <ClosuresCard closures={closures} />

      <Playground configured={settings.configured} />
    </div>
  );
}
