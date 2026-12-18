"use client";

import {
  BookOpen,
  CalendarClock,
  House,
  Inbox,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/shared/ui/cn";
import {
  AccountMenu,
  type AccountMenuProps,
} from "@/shared/ui/shell/account-menu";
import { useAlertSound } from "@/shared/ui/shell/alert-sound";
import {
  useAttention,
  useAttentionTitle,
} from "@/shared/ui/shell/use-attention";

type SectionKey =
  "home" | "inbox" | "customers" | "appointments" | "knowledge" | "settings";
type Section = {
  key: SectionKey;
  href: string;
  icon: LucideIcon;
  base: string;
};

// "Performance" comes later with the dashboard (Part 7). Home is active only on "/" exactly.
const SECTIONS: Section[] = [
  { key: "home", href: "/", icon: House, base: "/" },
  { key: "inbox", href: "/inbox", icon: Inbox, base: "/inbox" },
  { key: "customers", href: "/customers", icon: Users, base: "/customers" },
  {
    key: "appointments",
    href: "/appointments",
    icon: CalendarClock,
    base: "/appointments",
  },
  { key: "knowledge", href: "/knowledge", icon: BookOpen, base: "/knowledge" },
];
const SETTINGS: Section = {
  key: "settings",
  href: "/settings/agent",
  icon: Settings,
  base: "/settings",
};

const isActive = (s: Section, pathname: string) =>
  pathname === s.base || pathname.startsWith(`${s.base}/`);

export type AppShellProps = AccountMenuProps & {
  /** Only business types with appointment requests (clinics) get the section. */
  showAppointments: boolean;
  /** Open unanswered questions; any → a dot on "Assistant info". */
  openQuestions: number;
  /** Conversations that need a person or await a reply (server count at render); kept live by one poll. */
  attention: number;
  /** Conversations with an alert pending (Part 4b); a rise plays the in-app sound. */
  alerts: number;
  /** The agent answers in this workspace: enabled and a model key configured. */
  agentOn: boolean;
  workspaceName: string;
  children: React.ReactNode;
};

/**
 * Signed-in frame (docs/superpowers/specs/2026-12-12-app-navigation-design.md): a top bar with the workspace,
 * the agent's state, a night "pill" of sections and the account menu; the page in one white panel under it;
 * on a phone the pill becomes a bottom bar. Owns the app-wide attention poll, tab title and alert sound.
 */
export function AppShell({
  showAppointments,
  openQuestions,
  attention: initialAttention,
  alerts: initialAlerts,
  agentOn,
  workspaceName,
  children,
  ...account
}: AppShellProps) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { count: attention, alerts } = useAttention({
    count: initialAttention,
    alerts: initialAlerts,
  });
  useAttentionTitle(attention);
  useAlertSound(alerts);

  const sections = SECTIONS.filter(
    (s) => s.key !== "appointments" || showAppointments,
  );
  const marker = (key: SectionKey): "count" | "dot" | null =>
    key === "inbox" && attention > 0
      ? "count"
      : key === "knowledge" && openQuestions > 0
        ? "dot"
        : null;

  return (
    <div className="h-dvh overflow-hidden bg-canvas">
      <div className="mx-auto flex h-full w-full max-w-[1480px] flex-col gap-3 p-2 sm:p-3">
        <header className="flex items-center gap-3 px-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-xl bg-dawn text-base font-bold text-dawn-ink"
              aria-hidden
            >
              {workspaceName.trim().charAt(0)}
            </span>
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold text-foreground">
                {workspaceName}
              </p>
              <Link
                href="/settings/agent"
                className="mt-0.5 inline-flex items-center gap-1.5 rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    agentOn ? "bg-emerald-500" : "bg-muted-foreground",
                  )}
                  aria-hidden
                />
                {agentOn ? t("agentOn") : t("agentOff")}
              </Link>
            </div>
          </div>

          <nav aria-label={t("label")} className="mx-auto hidden md:block">
            <ul className="flex items-center gap-0.5 rounded-full bg-night p-1 text-night-ink shadow-[0_10px_24px_-12px_rgba(18,26,58,0.6)]">
              {sections.map((s) => {
                const active = isActive(s, pathname);
                const mark = marker(s.key);
                const Icon = s.icon;
                return (
                  <li key={s.key}>
                    <Link
                      href={s.href}
                      title={t(s.key)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-full px-3.5 py-2 text-[0.8rem] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dawn lg:px-4",
                        active
                          ? "bg-dawn font-semibold text-dawn-ink"
                          : "opacity-80 hover:bg-white/10 hover:opacity-100",
                      )}
                    >
                      <Icon className="size-4" strokeWidth={1.8} aria-hidden />
                      {t(`short.${s.key}`)}
                      {mark === "count" && (
                        <span
                          className={cn(
                            "min-w-5 rounded-full px-1.5 text-center text-[0.7rem] leading-5 font-bold",
                            active
                              ? "bg-dawn-ink text-dawn"
                              : "bg-dawn text-dawn-ink",
                          )}
                        >
                          {attention}
                          <span className="sr-only"> {t("attentionDot")}</span>
                        </span>
                      )}
                      {mark === "dot" && (
                        <span className="size-2 rounded-full bg-dawn">
                          <span className="sr-only">{t("unansweredDot")}</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="ms-auto flex items-center gap-2 md:ms-0">
            <Link
              href={SETTINGS.href}
              aria-label={t("settings")}
              aria-current={isActive(SETTINGS, pathname) ? "page" : undefined}
              className={cn(
                "hidden size-9 place-items-center rounded-xl bg-white text-ink-2 shadow-sm transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:grid",
                isActive(SETTINGS, pathname) &&
                  "bg-night text-night-ink hover:text-night-ink",
              )}
            >
              <Settings className="size-4.5" strokeWidth={1.8} aria-hidden />
            </Link>
            <AccountMenu {...account} side="bottom" />
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-auto rounded-[18px] bg-white shadow-[0_1px_2px_rgba(18,26,58,0.06),0_8px_24px_-12px_rgba(18,26,58,0.12)]">
          {children}
        </main>

        <nav aria-label={t("label")} className="md:hidden">
          <ul className="flex items-stretch justify-around rounded-2xl bg-night px-1 py-1.5 text-night-ink">
            {[...sections, SETTINGS].map((s) => {
              const active = isActive(s, pathname);
              const mark = marker(s.key);
              const Icon = s.icon;
              return (
                <li key={s.key} className="flex-1">
                  <Link
                    href={s.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex flex-col items-center gap-1 rounded-xl py-1.5 text-[0.65rem] focus-visible:outline-2 focus-visible:outline-dawn",
                      active ? "text-dawn" : "opacity-75",
                    )}
                  >
                    <Icon className="size-5" strokeWidth={1.8} aria-hidden />
                    {t(`short.${s.key}`)}
                    {mark && (
                      <span className="absolute top-0.5 start-1/2 ms-2 size-2 rounded-full bg-dawn">
                        <span className="sr-only">
                          {t(
                            mark === "count" ? "attentionDot" : "unansweredDot",
                          )}
                        </span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}
