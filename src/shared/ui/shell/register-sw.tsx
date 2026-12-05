"use client";

import { useEffect } from "react";

/**
 * Registers /public/sw.js for signed-in users (rendered by the app layout). The worker only shows Push alerts;
 * `updateViaCache: "none"` makes the browser check for a new version on every load. No-op when unsupported.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // Not fatal: the app works without it; Push simply cannot be enabled on this device.
    });
  }, []);
  return null;
}
