// WhatsApp's customer service window: free-form messages may be sent for 24 hours after the customer's
// last message (by Meta's clock: conversation.lastInboundAt holds Meta's timestamp, see inbound.ts).
// We stop 5 minutes early, so a send that is slow or retried never lands just outside the window.

export const WINDOW_MS = 24 * 3600e3;
export const WINDOW_MARGIN_MS = 5 * 60e3;

/** The last moment we send in this conversation, or null when the customer never wrote. */
export function windowOpenUntil(lastInboundAt: Date | null): Date | null {
  return lastInboundAt ? new Date(lastInboundAt.getTime() + WINDOW_MS - WINDOW_MARGIN_MS) : null;
}

export function isWindowOpen(lastInboundAt: Date | null, now: Date): boolean {
  const until = windowOpenUntil(lastInboundAt);
  return until !== null && now.getTime() < until.getTime();
}
