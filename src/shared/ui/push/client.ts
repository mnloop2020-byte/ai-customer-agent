"use client";

import {
  removeMyDeviceEverywhereAction,
  removeMyPushSubscriptionAction,
  saveMyPushSubscriptionAction,
} from "@/modules/notifications/actions";
import type { ActionResult } from "@/shared/errors/action-result";

// Browser side of Push (Part 4b): what this device supports, its subscription, enabling/disabling it for the
// active workspace, and stopping it on sign-out. The server keeps one row per workspace for the same endpoint.

export type PushSupport = "supported" | "unsupported" | "ios-needs-install";

/** VAPID public key (base64url, no padding) → the bytes `pushManager.subscribe` expects. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

type Environment = {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  standalone: boolean;
  userAgent: string;
  touchPoints: number;
};

/**
 * iPhone/iPad Safari offers Push only to an app added to the Home Screen (iOS 16.4+): before that the Push API is
 * missing, which is the case to explain. iPadOS reports itself as a Mac; touch points tell them apart.
 */
export function pushSupportOf(env: Environment): PushSupport {
  const ios = /iPhone|iPad|iPod/.test(env.userAgent) || (/Macintosh/.test(env.userAgent) && env.touchPoints > 1);
  if (env.serviceWorker && env.pushManager && env.notification) return "supported";
  return ios && !env.standalone ? "ios-needs-install" : "unsupported";
}

export function pushSupport(): PushSupport {
  return pushSupportOf({
    serviceWorker: "serviceWorker" in navigator,
    pushManager: "PushManager" in window,
    notification: "Notification" in window,
    standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true,
    userAgent: navigator.userAgent,
    touchPoints: navigator.maxTouchPoints ?? 0,
  });
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration("/")) ?? null;
}

/** This browser's Push endpoint, or null when it has no subscription (or no service worker yet). */
export async function currentEndpoint(): Promise<string | null> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub?.endpoint ?? null;
}

/**
 * Asks for permission (first time), subscribes this browser and stores it for the active workspace.
 * "denied": the user or browser blocked notifications. An existing subscription is reused (same endpoint for all
 * workspaces); a subscription made with another key is replaced.
 */
export async function enablePushOnThisDevice(vapidPublicKey: string): Promise<ActionResult | "denied"> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  const sameKey = sub?.options.applicationServerKey
    ? new Uint8Array(sub.options.applicationServerKey).every((b, i) => b === applicationServerKey[i])
    : false;
  if (sub && !sameKey) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const json = sub.toJSON();
  return saveMyPushSubscriptionAction({
    endpoint: sub.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
  });
}

/** Stops Push from the active workspace on this device; the browser subscription is dropped only if unused. */
export async function disablePushOnThisDevice(): Promise<ActionResult> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return { ok: true };
  const result = await removeMyPushSubscriptionAction(sub.endpoint);
  if (!result.ok && result.code !== "NOT_FOUND") return result; // NOT_FOUND: already off here
  if (!result.ok || !result.value.stillUsedElsewhere) await sub.unsubscribe().catch(() => undefined);
  return { ok: true };
}

/**
 * Sign-out: this device stops receiving Push from every workspace of this user. Never throws and never blocks
 * the sign-out: errors are swallowed.
 */
export async function unsubscribeThisDeviceOnSignOut(): Promise<void> {
  try {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await removeMyDeviceEverywhereAction(sub.endpoint);
    await sub.unsubscribe();
  } catch {
    // Sign-out goes on; at worst the server rows are cleaned on the next 404/410.
  }
}
