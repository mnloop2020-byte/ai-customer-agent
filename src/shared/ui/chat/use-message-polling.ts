"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageView } from "@/modules/messaging/conversations";
import {
  applyMedia,
  applyStatuses,
  initialCursor,
  mergeMessages,
  nextPollDelay,
  type ChatMessage,
  type MediaUpdate,
  type StatusUpdate,
} from "@/shared/ui/chat/polling";

type Send = (msg: { clientMessageId: string; body: string }) => Promise<Response>;

/**
 * Keeps a conversation on screen up to date by polling, and sends with an optimistic copy.
 * - Polls every 3 s while active, 15 s when idle, never while the tab is hidden, and honours Retry-After.
 * - A send shows at once (pending), is replaced by the stored message, or is marked failed; retry reuses
 *   the same clientMessageId so the server stores it once even if the first attempt did arrive.
 * - A 404 from either call means the chat is gone (disabled or access lost): `unavailable` and polling stops.
 * Used by the visitor page and the staff screen; only the two fetch functions differ.
 */
export function useMessagePolling<Page extends object = object>(opts: {
  initial: MessageView[];
  fetchAfter: (after: number) => Promise<Response>;
  send: Send;
  /** Called with each successful poll's whole JSON (e.g. the staff route's agent flags). */
  onPage?: (page: Page) => void;
}): {
  messages: ChatMessage[];
  send(body: string): void;
  retry(clientMessageId: string): void;
  /** Moves the ticks of shown messages (the staff poll's `statuses`, or a local change such as a resend). */
  applyStatuses(updates: StatusUpdate[]): void;
  unavailable: boolean;
} {
  const [messages, setMessages] = useState<ChatMessage[]>(() => mergeMessages([], opts.initial));
  const [unavailable, setUnavailable] = useState(false);

  const cursor = useRef(initialCursor(opts.initial));
  const startEmpty = useRef(opts.initial.length === 0);
  const lastNewMessageAt = useRef(0); // set when polling starts
  const retryAfterSec = useRef<number | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopped = useRef(false);
  const fetchAfter = useRef(opts.fetchAfter);
  const sendRef = useRef(opts.send);
  const onPage = useRef(opts.onPage);
  useEffect(() => {
    fetchAfter.current = opts.fetchAfter;
    sendRef.current = opts.send;
    onPage.current = opts.onPage;
  });

  const stop = useCallback(() => {
    stopped.current = true;
    if (timer.current) clearTimeout(timer.current);
    setUnavailable(true);
  }, []);

  // Only polls move the cursor: a sent message may get seq N+1 before the poll has fetched message N
  // (e.g. a reply from the other side), and advancing past it would skip N for good.
  const addStored = useCallback((incoming: MessageView[], fromPoll: boolean) => {
    if (incoming.length === 0) return;
    lastNewMessageAt.current = Date.now();
    if (fromPoll) cursor.current = Math.max(cursor.current, ...incoming.map((m) => m.seq));
    setMessages((current) => mergeMessages(current, incoming));
  }, []);

  useEffect(() => {
    stopped.current = false;
    lastNewMessageAt.current = Date.now(); // a freshly opened chat counts as active

    const schedule = (delayOverride?: number) => {
      if (timer.current) clearTimeout(timer.current);
      if (stopped.current) return;
      const delay =
        delayOverride ??
        nextPollDelay({
          hidden: document.visibilityState === "hidden",
          lastNewMessageAt: lastNewMessageAt.current,
          now: Date.now(),
          retryAfterSec: retryAfterSec.current,
        });
      if (delay !== null) timer.current = setTimeout(poll, delay);
    };

    const poll = async () => {
      let more = false;
      try {
        const res = await fetchAfter.current(cursor.current);
        retryAfterSec.current = undefined;
        if (res.status === 404) return stop();
        if (res.status === 429) {
          const seconds = Number(res.headers.get("retry-after"));
          retryAfterSec.current = Number.isFinite(seconds) && seconds > 0 ? seconds : 15;
        } else if (res.ok) {
          const page = (await res.json()) as { messages: MessageView[]; lastSeq: number; statuses?: StatusUpdate[]; media?: MediaUpdate[] };
          addStored(page.messages, true);
          if (page.statuses) {
            const statuses = page.statuses;
            setMessages((current) => applyStatuses(current, statuses));
          }
          if (page.media) {
            const media = page.media;
            setMessages((current) => applyMedia(current, media));
          }
          onPage.current?.(page as unknown as Page);
          more = page.messages.length > 0 && cursor.current < page.lastSeq; // a capped page: fetch the rest now
        }
      } catch {
        // Network error: try again on the normal schedule.
      }
      schedule(more ? 0 : undefined);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") schedule(0); // catch up at once when the tab comes back
      else if (timer.current) clearTimeout(timer.current);
    };

    document.addEventListener("visibilitychange", onVisibility);
    schedule(startEmpty.current ? 0 : undefined); // nothing on screen yet: fetch at once
    return () => {
      stopped.current = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [addStored, stop]);

  const deliver = useCallback(
    async (clientMessageId: string, body: string) => {
      const mark = (patch: Partial<ChatMessage>) =>
        setMessages((current) => current.map((m) => (m.clientMessageId === clientMessageId && m.id.startsWith("pending:") ? { ...m, ...patch } : m)));
      try {
        const res = await sendRef.current({ clientMessageId, body });
        if (res.status === 404) {
          mark({ pending: false, failed: true });
          return stop();
        }
        if (!res.ok) return mark({ pending: false, failed: true });
        const { message } = (await res.json()) as { message: MessageView };
        addStored([message], false);
      } catch {
        mark({ pending: false, failed: true });
      }
    },
    [addStored, stop],
  );

  const send = useCallback(
    (body: string) => {
      const clientMessageId = crypto.randomUUID();
      const optimistic: ChatMessage = {
        id: `pending:${clientMessageId}`,
        seq: Number.MAX_SAFE_INTEGER,
        direction: "INBOUND", // replaced by the stored message; the list places pending sends as the user's own
        senderType: "CONTACT",
        senderName: null,
        body,
        status: "PENDING",
        clientMessageId,
        createdAt: new Date(),
        contentType: "TEXT",
        failureCode: null,
        pending: true,
      };
      setMessages((current) => [...current, optimistic]);
      void deliver(clientMessageId, body);
    },
    [deliver],
  );

  const retry = useCallback(
    (clientMessageId: string) => {
      const failed = messages.find((m) => m.clientMessageId === clientMessageId && m.failed);
      if (!failed) return;
      setMessages((current) =>
        current.map((m) => (m.id === failed.id ? { ...m, pending: true, failed: false } : m)),
      );
      void deliver(clientMessageId, failed.body);
    },
    [messages, deliver],
  );

  const applyStatusUpdates = useCallback((updates: StatusUpdate[]) => {
    setMessages((current) => applyStatuses(current, updates));
  }, []);

  return { messages, send, retry, applyStatuses: applyStatusUpdates, unavailable };
}
