"use client";

import { cn } from "@/shared/ui/cn";

/** An on/off switch (role="switch"), labelled by the element whose id is `labelledBy`. Mirrors in RTL. */
export function Switch({
  checked,
  onChange,
  labelledBy,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  labelledBy: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
        checked ? "bg-primary" : "bg-black/15",
      )}
    >
      <span
        aria-hidden
        className={cn("size-5 rounded-full bg-white shadow-sm transition-transform", checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0")}
      />
    </button>
  );
}
