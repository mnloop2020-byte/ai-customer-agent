"use client";

import { BookOpen, CalendarClock, Inbox, Settings, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Direction } from "radix-ui";
import { cn } from "@/shared/ui/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/components/tooltip";
import { AccountMenu, type AccountMenuProps } from "@/shared/ui/shell/account-menu";
import { useAlertSound } from "@/shared/ui/shell/alert-sound";
import { useAttention, useAttentionTitle } from "@/shared/ui/shell/use-attention";

type NavItem = { key: "inbox" | "customers" | "appointments" | "knowledge" | "settings"; href: string; icon: LucideIcon };

// "Performance" returns with the dashboard (Part 7).
const PRIMARY: NavItem[] = [
  { key: "inbox", href: "/inbox", icon: Inbox },
  { key: "customers", href: "/customers", icon: Users },
  { key: "appointments", href: "/appointments", icon: CalendarClock },
  { key: "knowledge", href: "/knowledge", icon: BookOpen },
];
const SETTINGS: NavItem = { key: "settings", href: "/settings/members", icon: Settings };

function isActive(item: NavItem, pathname: string): boolean {
  if (item.key === "settings") return pathname.startsWith("/settings");
  if (item.key === "customers") return pathname.startsWith("/customers");
  if (item.key === "appointments") return pathname.startsWith("/appointments");
  if (item.key === "knowledge") return pathname.startsWith("/knowledge");
  return pathname === "/inbox" || pathname.startsWith("/inbox/");
}

/** `dot`: what waits for the team there, as the dot's screen-reader label (none → no dot). */
function RailLink({ item, pathname, dot }: { item: NavItem; pathname: string; dot?: "unansweredDot" | "attentionDot" }) {
  const t = useTranslations("nav");
  const active = isActive(item, pathname);
  const Icon = item.icon;
  // Radix positions with physical sides; the rail sits at the inline start, so open toward the content.
  const towardContent = Direction.useDirection() === "rtl" ? "left" : "right";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={item.href}
          aria-label={t(item.key)}
          aria-current={active ? "page" : undefined}
          className={cn(
            "relative grid size-9 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-black/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            active && "bg-black/6 text-foreground",
          )}
        >
          <Icon className="size-4.5" strokeWidth={1.8} aria-hidden />
          {dot && (
            <span className="absolute end-1.5 top-1.5 size-2 rounded-full border border-white bg-attention">
              <span className="sr-only">{t(dot)}</span>
            </span>
          )}
        </Link>
      </TooltipTrigger>
      <TooltipContent side={towardContent}>{t(item.key)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * showAppointments: only business types with appointment requests (clinics) get the item.
 * openQuestions: open unanswered questions; any → a dot on Knowledge.
 * attention: conversations that need a person or await a reply (server count at render); kept live by a
 * poll, shown as a dot on Inbox and as "(n) " in the tab title on every app page.
 * alerts: conversations with an alert pending (Part 4b); a rise plays the in-app sound.
 */
export function Rail({
  showAppointments,
  openQuestions,
  attention: initialAttention,
  alerts: initialAlerts,
  ...props
}: AccountMenuProps & { showAppointments: boolean; openQuestions: number; attention: number; alerts: number }) {
  const t = useTranslations();
  const pathname = usePathname();
  const { count: attention, alerts } = useAttention({ count: initialAttention, alerts: initialAlerts });
  useAttentionTitle(attention);
  useAlertSound(alerts);
  return (
    <nav
      aria-label={t("nav.label")}
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-e border-black/7 bg-white/35 py-3"
    >
      <span className="mb-3 grid size-7 place-items-center rounded-lg bg-foreground text-sm font-bold text-background" aria-hidden>
        {t("app.name").charAt(0)}
      </span>
      {PRIMARY.filter((item) => item.key !== "appointments" || showAppointments).map((item) => (
        <RailLink
          key={item.key}
          item={item}
          pathname={pathname}
          dot={
            item.key === "knowledge" && openQuestions > 0
              ? "unansweredDot"
              : item.key === "inbox" && attention > 0
                ? "attentionDot"
                : undefined
          }
        />
      ))}
      <div className="flex-1" />
      <RailLink item={SETTINGS} pathname={pathname} />
      <AccountMenu {...props} />
    </nav>
  );
}
