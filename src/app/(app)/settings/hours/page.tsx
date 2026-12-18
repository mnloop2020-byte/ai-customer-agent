import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { listClosures } from "@/modules/agent/closures";
import { getAgentSettings } from "@/modules/agent/settings";
import { ClosuresCard } from "../agent/closures-card";
import { ProfileForm } from "../agent/profile-form";

/** Opening hours (or always open) and holidays: the schedule the agent and the alerts follow (Part 4c). */
export default async function HoursSettingsPage() {
  const requestHeaders = await headers();
  const [settings, closures, t] = await Promise.all([
    getAgentSettings(requestHeaders),
    listClosures(requestHeaders),
    getTranslations("hoursSettings"),
  ]);

  return (
    <div className="grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("subtitle")}</p>
      </header>
      <ProfileForm
        part="hours"
        businessDescription={settings.businessDescription}
        openingHours={settings.openingHours}
        alwaysOpen={settings.alwaysOpen}
        agentEnabled={settings.enabled}
      />
      <ClosuresCard closures={closures} />
    </div>
  );
}
