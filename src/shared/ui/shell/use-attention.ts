"use client";

import { useEffect, useState } from "react";

const POLL_MS = 15_000;
const PREFIX = /^\(\d+\) /;

export type Attention = { count: number; alerts: number };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * The app-wide attention count (conversations that need a person or await a reply) and the number of
 * conversations with an alert pending (Part 4b, for the in-app sound): polls GET /api/inbox/attention every 15 s
 * while the tab is visible, and at once when it becomes visible again. A failed read keeps the last numbers.
 */
export function useAttention(initial: Attention): Attention {
  const [state, setState] = useState(initial);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/inbox/attention", { cache: "no-store" });
        if (!response.ok) return;
        const body: unknown = await response.json();
        const { count, alerts } = body as { count?: unknown; alerts?: unknown };
        if (!cancelled && isCount(count) && isCount(alerts)) setState({ count, alerts });
      } catch {
        // offline or the server restarting: try again on the next tick
      }
    };
    const timer = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);

  return state;
}

/**
 * Keeps "(n) " in front of the tab title on every app page (none when n = 0). Next.js owns <title> and
 * rewrites it on navigation, so the prefix is re-applied whenever the <head> changes.
 */
export function useAttentionTitle(count: number): void {
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(PREFIX, "");
      const wanted = count > 0 ? `(${count}) ${base}` : base;
      if (document.title !== wanted) document.title = wanted; // equal → no write, so no observer loop
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [count]);
}
