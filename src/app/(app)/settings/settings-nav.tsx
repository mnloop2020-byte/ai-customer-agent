"use client";

import { Bell, Clock, MessageSquare, Sparkles, Users, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/ui/cn";

export type SettingsNavGroup = { label: string; items: Array<{ href: string; label: string; icon: SettingsIcon }> };
export type SettingsIcon = "agent" | "hours" | "webChat" | "members" | "quickReplies" | "notifications";

const ICONS: Record<SettingsIcon, LucideIcon> = {
  agent: Sparkles,
  hours: Clock,
  webChat: MessageSquare,
  members: Users,
  quickReplies: Zap,
  notifications: Bell,
};

/**
 * The settings menu: grouped, with icons, on the inline start of the page (a scrolling row on a phone).
 * The current page is marked for screen readers too.
 */
export function SettingsNav({ label, title, groups }: { label: string; title: string; groups: SettingsNavGroup[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="border-black/6 md:sticky md:top-0 md:self-start md:border-e md:py-8 md:ps-5 md:pe-4">
      <p className="hidden px-3 pb-4 text-lg font-semibold md:block">{title}</p>
      <div className="flex gap-1 overflow-x-auto px-4 pt-4 md:grid md:gap-5 md:overflow-visible md:p-0">
        {groups.map((group) => (
          <div key={group.label} className="flex gap-1 md:grid md:gap-0.5">
            <p className="hidden px-3 pb-1 text-xs font-medium text-muted-foreground md:block">{group.label}</p>
            {group.items.map((item) => {
              const current = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = ICONS[item.icon];
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    current ? "bg-night font-medium text-night-ink" : "text-ink-2 hover:bg-canvas hover:text-foreground",
                  )}
                >
                  <Icon aria-hidden className={cn("size-4", current && "text-dawn")} strokeWidth={1.8} />
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
