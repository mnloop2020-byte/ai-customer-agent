"use client";

import { useTranslations } from "next-intl";
import { ConversationPane, type PaneConversation } from "@/shared/ui/chat/conversation-pane";
import { Section } from "./section";

export type PanelConversation = PaneConversation;

/**
 * The customer's conversation on their page: the shared staff pane (agent banner, messages, reply) inside
 * the page's card. Seeing it here marks it read for the team, as in the inbox.
 */
export function ConversationPanel({ conversation }: { conversation: PanelConversation }) {
  const t = useTranslations();
  return (
    <div id="conversation" className="scroll-mt-4">
      <Section
        title={t("conversation.title")}
        action={
          <span className="rounded-full bg-accent px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
            {t(`conversation.channel_${conversation.channel}`)}
          </span>
        }
      >
        <ConversationPane conversation={conversation} />
      </Section>
    </div>
  );
}
