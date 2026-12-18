"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import type { QuickReplyView } from "@/modules/inbox/quick-replies";
import {
  ConversationPane,
  type PaneConversation,
} from "@/shared/ui/chat/conversation-pane";
import { WhatsAppMark } from "@/shared/ui/chat/whatsapp-mark";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { useInboxQuery } from "../inbox-list";
import { useQuickReplyPicker } from "../quick-reply-picker";
import { ContactInfoPanel, type InfoContact } from "./contact-info-panel";

/**
 * The open conversation in the inbox: a header (back on a phone, the customer's name → info panel, the
 * channel), then the shared staff pane (agent banner, messages, reply box with saved replies).
 */
export function InboxConversation({
  conversation,
  contact,
  replies,
}: {
  conversation: PaneConversation;
  contact: InfoContact;
  replies: Array<Pick<QuickReplyView, "id" | "title" | "body">>;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { suffix } = useInboxQuery();
  const picker = useQuickReplyPicker(replies);
  const [infoOpen, setInfoOpen] = useState(false);
  const nameButton = useRef<HTMLButtonElement>(null);
  const closeInfo = useCallback(() => {
    setInfoOpen(false);
    nameButton.current?.focus();
  }, []);
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;

  return (
    <div className="flex h-full min-h-0">
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex items-center gap-2 border-b border-black/6 px-2 py-2.5 sm:px-4">
          <Link
            href={`/inbox${suffix}`}
            scroll={false}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-black/5 md:hidden"
          >
            <Back aria-hidden className="size-5" />
            <span className="sr-only">{t("inbox.back")}</span>
          </Link>
          <button
            ref={nameButton}
            type="button"
            onClick={() => setInfoOpen(true)}
            aria-label={t("inbox.showInfo", { name: contact.displayName })}
            aria-expanded={infoOpen}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1 text-start hover:bg-black/4 focus-visible:outline-2 focus-visible:outline-ring 2xl:pointer-events-none"
          >
            <CustomerAvatar
              id={contact.id}
              name={contact.displayName}
              className="size-10 text-sm"
            />
            <span className="grid min-w-0">
              <span className="truncate text-[15px] font-semibold">
                <bdi>{contact.displayName}</bdi>
              </span>
              <span className="truncate text-xs text-brand 2xl:hidden">
                {t("inbox.info")}
              </span>
            </span>
          </button>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-canvas px-3 py-1 text-xs font-medium text-ink-2">
            {conversation.channel === "WHATSAPP" && (
              <WhatsAppMark className="size-3.5" />
            )}
            {t(`conversation.channel_${conversation.channel}`)}
          </span>
        </header>

        <div className="min-h-0 flex-1 p-3 sm:p-4">
          <ConversationPane
            conversation={conversation}
            composerAddon={picker}
            fill
          />
        </div>

        <ContactInfoPanel
          contact={contact}
          open={infoOpen}
          onClose={closeInfo}
        />
      </div>
      <ContactInfoPanel contact={contact} docked />
    </div>
  );
}
