import { getTranslations } from "next-intl/server";
import { SettingsNav } from "./settings-nav";

/** Every settings page shares the grouped menu (business, channels, team) beside one fixed-width column. */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("settingsNav");
  return (
    <div className="grid min-h-full content-start md:grid-cols-[250px_minmax(0,1fr)]">
      <SettingsNav
        label={t("label")}
        title={t("title")}
        groups={[
          {
            label: t("groupBusiness"),
            items: [
              { href: "/settings/agent", label: t("agent"), icon: "agent" },
              { href: "/settings/hours", label: t("hours"), icon: "hours" },
            ],
          },
          { label: t("groupChannels"), items: [{ href: "/settings/web-chat", label: t("webChat"), icon: "webChat" }] },
          {
            label: t("groupTeam"),
            items: [
              { href: "/settings/members", label: t("members"), icon: "members" },
              { href: "/settings/quick-replies", label: t("quickReplies"), icon: "quickReplies" },
              { href: "/settings/notifications", label: t("notifications"), icon: "notifications" },
            ],
          },
        ]}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
