import { cn } from "@/shared/ui/cn";

/** Calm, distinguishable avatar colors (white text passes contrast on each). */
const COLORS = ["#2f9e6b", "#8a63d2", "#3b82c4", "#d06a4a", "#b7862a", "#4f6b8a"];

function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

/** The first letter of the customer's name on a stable color (same customer → same color). */
export function CustomerAvatar({ id, name, className }: { id: string; name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-white", className)}
      style={{ backgroundColor: colorFor(id) }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
