"use client";

import { SendHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { ConversationChannel } from "@/generated/prisma/enums";
import { sendStaffMessageAction } from "@/modules/messaging/actions";
import type { MessageView } from "@/modules/messaging/conversations";
import type { ActionFailure } from "@/shared/errors/action-result";
import { MessageList } from "@/shared/ui/chat/message-list";
import { useMessagePolling } from "@/shared/ui/chat/use-message-polling";
import { Button } from "@/shared/ui/components/button";
import { Section } from "./section";

export type PanelConversation = { conversationId: string; channel: ConversationChannel; messages: MessageView[]; lastSeq: number };

const BODY_MAX = 2000;
const STATUS_OF: Partial<Record<ActionFailure["code"], number>> = { NOT_FOUND: 404, VALIDATION: 422, RATE_LIMITED: 429, UNAUTHENTICATED: 401 };

/** The server action's result in the shape the polling hook expects from a send. */
async function sendViaAction(conversationId: string, msg: { clientMessageId: string; body: string }): Promise<Response> {
  const result = await sendStaffMessageAction(conversationId, msg);
  if (result.ok) return Response.json({ message: result.value });
  return new Response(null, { status: STATUS_OF[result.code] ?? 500 });
}

/**
 * The customer's conversation on their page: polls the staff route and replies through the server action.
 * Staff see who sent each reply (the visitor sees the workspace name instead).
 */
export function ConversationPanel({ conversation }: { conversation: PanelConversation }) {
  const t = useTranslations();
  const { conversationId, channel } = conversation;
  const { messages, send, retry, unavailable } = useMessagePolling({
    initial: conversation.messages,
    initialLastSeq: conversation.lastSeq,
    fetchAfter: (after) => fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages?after=${after}`, { cache: "no-store" }),
    send: (msg) => sendViaAction(conversationId, msg),
  });
  const [draft, setDraft] = useState("");
  const canReply = channel === "WEB_CHAT" && !unavailable;

  function submit() {
    const body = draft.trim();
    if (!body || !canReply) return;
    send(body);
    setDraft("");
  }

  return (
    <div id="conversation" className="scroll-mt-4">
      <Section
        title={t("conversation.title")}
        action={<span className="rounded-full bg-accent px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">{t(`conversation.channel_${channel}`)}</span>}
      >
        <div className="max-h-[420px] min-h-24 overflow-y-auto rounded-xl bg-[#fafbfc] p-3">
          {messages.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("conversation.empty")}</p>
          ) : (
            <MessageList messages={messages} own="OUTBOUND" ownLabel={t("chat.you")} onRetry={retry} />
          )}
        </div>
        {unavailable && (
          <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {t("conversation.unavailable")}
          </p>
        )}
        {channel === "WHATSAPP" ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("conversation.whatsappSoon")}</p>
        ) : (
          <form
            className="mt-2.5 flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label htmlFor="staff-draft" className="sr-only">
              {t("chat.placeholder")}
            </label>
            <textarea
              id="staff-draft"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submit();
                }
              }}
              rows={2}
              maxLength={BODY_MAX}
              disabled={!canReply}
              placeholder={t("chat.placeholder")}
              className="w-full resize-none rounded-lg border border-black/10 bg-white px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <Button type="submit" size="icon" className="size-9" disabled={!canReply || !draft.trim()} aria-label={t("chat.send")}>
              <SendHorizontal className="size-4 rtl:-scale-x-100" />
            </Button>
          </form>
        )}
      </Section>
    </div>
  );
}
