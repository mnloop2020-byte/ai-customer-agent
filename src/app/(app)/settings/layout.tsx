import { getTranslations } from "next-intl/server";
import { SettingsNav } from "./settings-nav";

/** Every settings page shares the section tabs (Members, Website chat, AI agent, Saved replies, Notifications). */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("settingsNav");
  return (
    <div className="grid content-start">
      <SettingsNav
        label={t("label")}
        items={[
          { href: "/settings/members", label: t("members") },
          { href: "/settings/web-chat", label: t("webChat") },
          { href: "/settings/agent", label: t("agent") },
          { href: "/settings/quick-replies", label: t("quickReplies") },
          { href: "/settings/notifications", label: t("notifications") },
        ]}
      />
      {children}
    </div>
  );
}
