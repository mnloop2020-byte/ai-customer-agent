import { parsePhoneNumberFromString } from "libphonenumber-js";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getContact } from "@/modules/crm/contacts";
import { listQuickReplies } from "@/modules/inbox/quick-replies";
import { getConversationForStaff } from "@/modules/messaging/staff";
import { AppError } from "@/shared/errors/app-error";
import type { InfoContact } from "./contact-info-panel";
import { InboxConversation } from "./inbox-conversation";

const NOTES_SHOWN = 3;

/** /inbox/<conversationId>: the open conversation beside the list (full screen on a phone). Reading it here marks nothing read — the visible pane does. */
export default async function InboxConversationPage({ params }: { params: Promise<{ conversationId: string }> }) {
  const { conversationId } = await params;
  const requestHeaders = await headers();

  let conversation: Awaited<ReturnType<typeof getConversationForStaff>> | null = null;
  try {
    conversation = await getConversationForStaff(requestHeaders, conversationId);
  } catch (error) {
    if (!(error instanceof AppError && (error.code === "NOT_FOUND" || error.code === "VALIDATION"))) throw error;
  }
  if (!conversation) notFound(); // outside try/catch: notFound() throws

  const [detail, replies] = await Promise.all([getContact(requestHeaders, conversation.contactId), listQuickReplies(requestHeaders)]);
  const contact: InfoContact = {
    id: detail.id,
    displayName: detail.displayName,
    phone: detail.primaryPhone ? (parsePhoneNumberFromString(detail.primaryPhone)?.formatInternational() ?? detail.primaryPhone) : null,
    email: detail.email,
    webVisitor: detail.webVisitor,
    lead: detail.lead ? { title: detail.lead.title, status: detail.lead.status } : null,
    nextStep: detail.nextStep,
    notes: detail.notes.slice(0, NOTES_SHOWN).map((n) => ({ id: n.id, body: n.body, authorName: n.authorName, createdAt: n.createdAt })),
  };

  return (
    <InboxConversation
      key={conversation.conversationId}
      conversation={{
        conversationId: conversation.conversationId,
        channel: conversation.channel,
        messages: conversation.messages,
        lastSeq: conversation.lastSeq,
        agent: conversation.agent,
        windowOpenUntil: conversation.windowOpenUntil,
      }}
      contact={contact}
      replies={replies.map((r) => ({ id: r.id, title: r.title, body: r.body }))}
    />
  );
}
