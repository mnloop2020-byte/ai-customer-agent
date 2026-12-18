"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const REFRESH_MS = 30_000;

/**
 * Keeps a server-rendered page (customers list, Home) current without a reload: re-renders it from the server every 30 s while the
 * tab is visible, and at once when the tab comes back. (The "(n)" tab title is the rail's app-wide count.)
 */
export function PageRefresher() {
  const router = useRouter();

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);

  return null;
}
