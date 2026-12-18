import { cn } from "@/shared/ui/cn";

/** Calm, distinguishable hues; the avatar is a soft tint of one with the letter in the full colour. */
const COLORS = ["#2f8a62", "#7653c4", "#2f6fb0", "#b8563a", "#9a6f1c", "#4a6584"];

function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

/** The first letter of the customer's name on a stable tint (same customer → same colour). Decorative. */
export function CustomerAvatar({ id, name, className }: { id: string; name: string; className?: string }) {
  const color = colorFor(id);
  return (
    <span
      aria-hidden
      className={cn("grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold", className)}
      style={{ color, backgroundColor: `color-mix(in srgb, ${color} 14%, white)` }}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
