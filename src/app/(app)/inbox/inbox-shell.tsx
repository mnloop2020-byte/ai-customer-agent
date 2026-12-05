"use client";

import { useSelectedLayoutSegment } from "next/navigation";
import { cn } from "@/shared/ui/cn";
import { InboxList, type InboxPage } from "./inbox-list";

/**
 * Two columns, WhatsApp Web style: the list and the open conversation. On a phone only one shows: the list
 * at /inbox, the conversation (full screen) at /inbox/<id>. The list stays mounted, so going back keeps
 * its place.
 */
export function InboxShell({ initial, children }: { initial: InboxPage; children: React.ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const openId = segment ? decodeURIComponent(segment) : null;
  return (
    <div className="flex h-[calc(100dvh-26px)] sm:h-[calc(100dvh-50px)]">
      <section
        className={cn(
          "min-h-0 w-full flex-col border-black/7 bg-white/30 md:flex md:w-[340px] md:shrink-0 md:border-e lg:w-[380px]",
          openId ? "hidden" : "flex",
        )}
      >
        <InboxList initial={initial} openId={openId} />
      </section>
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col md:flex", openId ? "flex" : "hidden")}>{children}</section>
    </div>
  );
}
