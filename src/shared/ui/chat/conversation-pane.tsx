"use client";

import { Bot, Check, SendHorizontal, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { ConversationChannel } from "@/generated/prisma/enums";
import { resumeAgentAction } from "@/modules/agent/actions";
import { markConversationReadAction } from "@/modules/inbox/actions";
import { retryFailedMessageAction, sendStaffMessageAction } from "@/modules/messaging/actions";
import type { AgentState, StaffMessageView } from "@/modules/messaging/staff";
import type { ActionFailure } from "@/shared/errors/action-result";
import { useAttendedRef } from "@/shared/ui/chat/attended";
import { MessageList } from "@/shared/ui/chat/message-list";
import type { StatusUpdate } from "@/shared/ui/chat/polling";
import { useMessagePolling } from "@/shared/ui/chat/use-message-polling";
import { ComposerGate, isWindowClosed } from "@/shared/ui/chat/window-lock";
import { Button } from "@/shared/ui/components/button";
import { cn } from "@/shared/ui/cn";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

export type PaneConversation = {
  conversationId: string;
  channel: ConversationChannel;
  messages: StaffMessageView[];
  lastSeq: number;
  agent: AgentState;
  /** WhatsApp: the last moment staff can reply (ISO); null = never (or another channel). */
  windowOpenUntil: string | null;
};

/** What a composer add-on (the inbox's saved-replies picker) can read and change. */
export type ComposerControls = { draft: string; setDraft: (value: string) => void; disabled: boolean };

/**
 * An add-on for the reply box: `render` draws next to it (e.g. a ⚡ button and a popup), and `onKeyDown`
 * sees each key first — returning true means it handled the key (Enter will not send).
 */
export type ComposerAddon = {
  render: (controls: ComposerControls) => ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>, controls: ComposerControls) => boolean;
};

const BODY_MAX = 2000;
const READ_DEBOUNCE_MS = 1000;
const STATUS_OF: Partial<Record<ActionFailure["code"], number>> = {
  NOT_FOUND: 404,
  VALIDATION: 422,
  RATE_LIMITED: 429,
  UNAUTHENTICATED: 401,
  WINDOW_CLOSED: 409,
};
/** How often an open pane re-checks the WhatsApp window without waiting for a poll. */
const WINDOW_CHECK_MS = 60_000;

/** The server action's result in the shape the polling hook expects from a send. */
async function sendViaAction(
  conversationId: string,
  msg: { clientMessageId: string; body: string },
  onWindowClosed: () => void,
): Promise<Response> {
  const result = await sendStaffMessageAction(conversationId, msg);
  if (result.ok) return Response.json({ message: result.value });
  if (result.code === "WINDOW_CLOSED") onWindowClosed();
  return new Response(null, { status: STATUS_OF[result.code] ?? 500 });
}

/** The current time, refreshed every minute: the WhatsApp window closes even when nothing is polled. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), WINDOW_CHECK_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * Marks the conversation read up to the highest message shown, only while the tab is visible (a person can
 * see it), debounced. Never from the server: a render or a link prefetch is not someone reading.
 */
function useMarkRead(conversationId: string, maxShownSeq: number, attended: { current: () => boolean }) {
  const marked = useRef(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = () => {
      if (document.visibilityState !== "visible" || maxShownSeq <= marked.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        marked.current = maxShownSeq;
        // Attended (a person is at the pane) also clears a pending alert; an idle screen only marks read.
        void markConversationReadAction(conversationId, maxShownSeq, attended.current());
      }, READ_DEBOUNCE_MS);
    };
    attempt();
    document.addEventListener("visibilitychange", attempt);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", attempt);
    };
  }, [conversationId, maxShownSeq, attended]);
}

/**
 * A conversation for staff — the customer page's panel and the inbox's open pane: the agent banner with
 * "resume", the messages (polled), and the reply box. The agent flags, the WhatsApp ticks and reply window
 * arrive with every poll; after the window closes the reply box gives way to the reason (spec §5.8).
 * `fill`: grow to the parent's height (inbox) instead of a 420 px box (customer page).
 */
export function ConversationPane({
  conversation,
  composerAddon,
  fill = false,
}: {
  conversation: PaneConversation;
  composerAddon?: ComposerAddon;
  fill?: boolean;
}) {
  const t = useTranslations();
  const { conversationId, channel } = conversation;
  const [agent, setAgent] = useState<AgentState>(conversation.agent);
  const [windowOpenUntil, setWindowOpenUntil] = useState(conversation.windowOpenUntil);
  const now = useMinuteClock();
  const resume = useCrmAction();
  const attended = useAttendedRef();
  const { messages, send, retry, applyStatuses, unavailable } = useMessagePolling<{
    agent?: AgentState;
    windowOpenUntil?: string | null;
    statuses?: StatusUpdate[];
  }>({
    initial: conversation.messages,
    // `attended=1` while a person is at the pane: the conversation then does not alert the team (Part 4b).
    fetchAfter: (after) =>
      fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages?after=${after}${attended.current() ? "&attended=1" : ""}`,
        { cache: "no-store" },
      ),
    send: (msg) => sendViaAction(conversationId, msg, () => setWindowOpenUntil(null)),
    onPage: (page) => {
      if (page.agent) setAgent(page.agent);
      if (page.windowOpenUntil !== undefined) setWindowOpenUntil(page.windowOpenUntil);
    },
  });
  const [draft, setDraft] = useState("");
  const windowClosed = isWindowClosed(channel, windowOpenUntil, now);
  const canReply = !unavailable && !windowClosed;
  const controls: ComposerControls = { draft, setDraft, disabled: !canReply };
  const maxShownSeq = messages.reduce((max, m) => (m.pending || m.failed ? max : Math.max(max, m.seq)), 0);
  useMarkRead(conversationId, maxShownSeq, attended);

  /** Clears "needs you" and any pause: "resume" when the agent is silent, "handled" when it is not. */
  function resumeAgent() {
    const wasPaused = agent.agentPaused;
    resume.run(
      () => resumeAgentAction(conversationId),
      () => {
        setAgent({ needsHuman: false, needsHumanReason: null, agentPaused: false, arrivedClosed: false, handoffSummary: null });
        toast.success(t(wasPaused ? "conversation.resumed" : "conversation.handledDone"));
      },
    );
  }

  /** Resends a staff WhatsApp message that failed; the poll then shows its new ticks. */
  async function retryFailed(messageId: string) {
    const result = await retryFailedMessageAction(messageId);
    if (result.ok) applyStatuses([{ id: messageId, status: "PENDING", failureCode: null }]);
    else toast.error(t(`errors.${result.code}`));
  }

  function submit() {
    const body = draft.trim();
    if (!body || !canReply) return;
    send(body);
    setDraft("");
  }

  return (
    <div className={cn("flex flex-col", fill && "h-full min-h-0")}>
      {(agent.needsHuman || agent.agentPaused) && (
        <div
          role="status"
          className={cn(
            "mb-3 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3",
            agent.needsHuman ? "border-[#fbe0b8] bg-[#fff6ea]" : "border-black/6 bg-canvas",
          )}
        >
          {agent.needsHuman ? (
            <TriangleAlert aria-hidden className="size-4 shrink-0 text-attention" />
          ) : (
            <Bot aria-hidden className="size-4 shrink-0 text-ink-2" />
          )}
          <div className="min-w-0 flex-1 text-sm">
            {agent.needsHuman && (
              <>
                <p className="font-semibold text-attention">
                  {t("conversation.needsHumanTitle")}
                  {agent.arrivedClosed && <span className="ms-2 text-xs font-medium text-ink-2">· {t("inbox.arrivedClosed")}</span>}
                </p>
                {agent.needsHumanReason && (
                  <p className="mt-0.5 leading-6 text-ink-2">{t(`conversation.needsHumanReason.${agent.needsHumanReason}`)}</p>
                )}
                {agent.handoffSummary && (
                  <p className="mt-1 leading-6 break-words text-ink-2">
                    <span className="font-medium">{t("conversation.handoffSummary")}</span> <bdi>{agent.handoffSummary}</bdi>
                  </p>
                )}
              </>
            )}
            <p className="text-xs text-muted-foreground">
              {t(!agent.agentPaused ? "conversation.stillAnswers" : agent.needsHuman ? "conversation.paused" : "conversation.pausedByStaff")}
            </p>
          </div>
          <Button type="button" className="h-9 rounded-xl px-3.5 font-semibold bg-dawn text-dawn-ink hover:bg-dawn/85" disabled={resume.pending} onClick={resumeAgent}>
            {agent.agentPaused ? <Bot aria-hidden /> : <Check aria-hidden />}
            {t(agent.agentPaused ? "conversation.resume" : "conversation.handled")}
          </Button>
        </div>
      )}
      <div className={cn("overflow-y-auto rounded-2xl bg-[#f7f8fb] p-4", fill ? "min-h-0 flex-1" : "max-h-[420px] min-h-24")}>
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("conversation.empty")}</p>
        ) : (
          <MessageList
            messages={messages}
            own="OUTBOUND"
            ownLabel={t("chat.you")}
            aiLabel={t("chat.agent")}
            onRetry={retry}
            channel={channel}
            onRetryFailed={windowClosed ? undefined : (id) => void retryFailed(id)}
          />
        )}
      </div>
      {unavailable && (
        <p role="alert" className="mt-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {t("conversation.unavailable")}
        </p>
      )}
      <ComposerGate channel={channel} windowOpenUntil={windowOpenUntil} now={now}>
        <form
          className="relative mt-3 flex items-end gap-2 rounded-2xl border border-black/8 bg-white p-1.5 focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/25"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {composerAddon?.render(controls)}
          <label htmlFor="staff-draft" className="sr-only">
            {t("chat.placeholder")}
          </label>
          <textarea
            id="staff-draft"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (composerAddon?.onKeyDown?.(event, controls)) return;
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            rows={2}
            maxLength={BODY_MAX}
            disabled={!canReply}
            placeholder={t("chat.placeholder")}
            className="w-full resize-none bg-transparent px-2.5 py-2 text-sm leading-6 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button type="submit" size="icon" className="size-10 shrink-0 rounded-xl bg-dawn text-dawn-ink hover:bg-dawn/85" disabled={!canReply || !draft.trim()} aria-label={t("chat.send")}>
            <SendHorizontal className="size-4 rtl:-scale-x-100" />
          </Button>
        </form>
      </ComposerGate>
    </div>
  );
}
