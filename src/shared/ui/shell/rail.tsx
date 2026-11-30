"use client";

import { BookOpen, CalendarClock, ChartColumn, Inbox, Settings, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Direction } from "radix-ui";
import { cn } from "@/shared/ui/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/components/tooltip";
import { AccountMenu, type AccountMenuProps } from "@/shared/ui/shell/account-menu";

type NavItem = { key: "inbox" | "customers" | "appointments" | "knowledge" | "performance" | "settings"; href: string; icon: LucideIcon };

// Screens arrive in later parts; until then those items lead to the dashboard.
const PRIMARY: NavItem[] = [
  { key: "inbox", href: "/", icon: Inbox },
  { key: "customers", href: "/customers", icon: Users },
  { key: "appointments", href: "/appointments", icon: CalendarClock },
  { key: "knowledge", href: "/", icon: BookOpen },
  { key: "performance", href: "/", icon: ChartColumn },
];
const SETTINGS: NavItem = { key: "settings", href: "/settings/members", icon: Settings };

function isActive(item: NavItem, pathname: string): boolean {
  if (item.key === "settings") return pathname.startsWith("/settings");
  if (item.key === "customers") return pathname.startsWith("/customers");
  if (item.key === "appointments") return pathname.startsWith("/appointments");
  return item.key === "inbox" && pathname === "/";
}

function RailLink({ item, pathname }: { item: NavItem; pathname: string }) {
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
            "grid size-9 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-black/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            active && "bg-black/6 text-foreground",
          )}
        >
          <Icon className="size-4.5" strokeWidth={1.8} aria-hidden />
        </Link>
      </TooltipTrigger>
      <TooltipContent side={towardContent}>{t(item.key)}</TooltipContent>
    </Tooltip>
  );
}

/** showAppointments: only business types with appointment requests (clinics) get the item. */
export function Rail({ showAppointments, ...props }: AccountMenuProps & { showAppointments: boolean }) {
  const t = useTranslations();
  const pathname = usePathname();
  return (
    <nav
      aria-label={t("nav.label")}
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-e border-black/7 bg-white/35 py-3"
    >
      <span className="mb-3 grid size-7 place-items-center rounded-lg bg-foreground text-sm font-bold text-background" aria-hidden>
        {t("app.name").charAt(0)}
      </span>
      {PRIMARY.filter((item) => item.key !== "appointments" || showAppointments).map((item) => (
        <RailLink key={item.key} item={item} pathname={pathname} />
      ))}
      <div className="flex-1" />
      <RailLink item={SETTINGS} pathname={pathname} />
      <AccountMenu {...props} />
    </nav>
  );
}
