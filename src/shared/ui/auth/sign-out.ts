"use client";

import { authClient } from "@/modules/identity/auth-client";
import { unsubscribeThisDeviceOnSignOut } from "@/shared/ui/push/client";

/**
 * The only way the app signs out (a guard test enforces it): this device first stops receiving Push from every
 * workspace of the user (never blocks the sign-out), then the session ends.
 */
export async function signOutThisDevice(): Promise<void> {
  await unsubscribeThisDeviceOnSignOut();
  await authClient.signOut();
}
