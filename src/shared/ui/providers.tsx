"use client";

import { Direction } from "radix-ui";
import { Toaster } from "@/shared/ui/components/sonner";
import { TooltipProvider } from "@/shared/ui/components/tooltip";

/** Client-side UI context: text direction for Radix (menus/tooltips open on the right side), tooltips, toasts. */
export function UiProviders({ dir, children }: { dir: "rtl" | "ltr"; children: React.ReactNode }) {
  return (
    <Direction.DirectionProvider dir={dir}>
      <TooltipProvider delayDuration={300}>
        {children}
        <Toaster position={dir === "rtl" ? "bottom-left" : "bottom-right"} />
      </TooltipProvider>
    </Direction.DirectionProvider>
  );
}
