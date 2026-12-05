import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { getMyNotificationSettings } from "@/modules/notifications/preferences";
import { vapidPublicKey } from "@/modules/notifications/push";
import { EmailAndHoursForm } from "./email-and-hours-form";
import { PushDevice, SoundToggle } from "./push-device";

/** Each member's own alert settings in the active workspace (owner and staff). Spec §5.8. */
export default async function NotificationSettingsPage() {
  const settings = await getMyNotificationSettings(await headers());
  const t = await getTranslations("notificationSettings");

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-6 py-8">
      <header>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>
      <PushDevice vapidPublicKey={vapidPublicKey()} />
      <EmailAndHoursForm initial={{ emailEnabled: settings.emailEnabled, outsideHours: settings.outsideHours }} email={settings.email} />
      <SoundToggle />
    </div>
  );
}
