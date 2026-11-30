"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/ui/cn";

/** Tabs between the settings sections; the current one is marked for screen readers too. */
export function SettingsNav({ label, items }: { label: string; items: Array<{ href: string; label: string }> }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="mx-auto flex w-full max-w-3xl gap-1 px-6 pt-6">
      {items.map((item) => {
        const current = pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              current ? "bg-foreground text-background" : "text-ink-2 hover:bg-black/5",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
