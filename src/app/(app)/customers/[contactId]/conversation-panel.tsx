"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ConversationChannel } from "@/generated/prisma/enums";
import { ConversationPane, type PaneConversation } from "@/shared/ui/chat/conversation-pane";
import { WhatsAppMark } from "@/shared/ui/chat/whatsapp-mark";
import { Section } from "./section";

export type PanelConversation = PaneConversation & { otherConversation: { id: string; channel: ConversationChannel } | null };

/**
 * The customer's latest conversation on their page: the shared staff pane (agent banner, messages, reply) inside
 * the page's card. Seeing it here marks it read for the team, as in the inbox. When the customer also wrote on
 * another channel, a link opens that conversation in the inbox.
 */
export function ConversationPanel({ conversation }: { conversation: PanelConversation }) {
  const t = useTranslations();
  const other = conversation.otherConversation;
  return (
    <div id="conversation" className="scroll-mt-4">
      <Section
        title={t("conversation.title")}
        action={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
            {conversation.channel === "WHATSAPP" && <WhatsAppMark className="size-3.5" />}
            {t(`conversation.channel_${conversation.channel}`)}
          </span>
        }
      >
        {other && (
          <p className="mb-2.5 text-sm">
            <Link href={`/inbox/${other.id}`} className="font-medium text-primary hover:underline">
              {t("conversation.otherChannelLink", { channel: t(`conversation.channel_${other.channel}`) })}
            </Link>
          </p>
        )}
        <ConversationPane conversation={conversation} />
      </Section>
    </div>
  );
}
