"use server";

// Thin bridges from the notification settings page and the sign-out flow to the notifications module.
// Each returns an ActionResult the screen translates. A member only ever touches their own rows.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { saveMyNotificationSettings, type OutsideHours } from "@/modules/notifications/preferences";
import {
  hasMyPushSubscription,
  removeMyDeviceEverywhere,
  removeMyPushSubscription,
  saveMyPushSubscription,
  type PushSubscriptionInput,
} from "@/modules/notifications/subscriptions";
import { sendTestPush } from "@/modules/notifications/test-push";
import { run, runAction, type ActionResult, type ActionValueResult } from "@/shared/errors/action-result";

export async function saveMyNotificationSettingsAction(input: {
  emailEnabled: boolean;
  outsideHours: OutsideHours;
}): Promise<ActionResult> {
  const result = await run(async () => saveMyNotificationSettings(await headers(), input));
  revalidatePath("/settings/notifications");
  return result;
}

export async function saveMyPushSubscriptionAction(input: PushSubscriptionInput): Promise<ActionResult> {
  return run(async () => saveMyPushSubscription(await headers(), input));
}

export async function removeMyPushSubscriptionAction(
  endpoint: string,
): Promise<ActionValueResult<{ stillUsedElsewhere: boolean }>> {
  return runAction(async () => removeMyPushSubscription(await headers(), endpoint));
}

export async function removeMyDeviceEverywhereAction(endpoint: string): Promise<ActionResult> {
  return run(async () => removeMyDeviceEverywhere(await headers(), endpoint));
}

export async function hasMyPushSubscriptionAction(endpoint: string): Promise<ActionValueResult<boolean>> {
  return runAction(async () => hasMyPushSubscription(await headers(), endpoint));
}

/** "Send test" for this device (own subscription only, 5 per minute). */
export async function sendTestPushAction(endpoint: string): Promise<ActionValueResult<{ delivered: boolean }>> {
  return runAction(async () => sendTestPush(await headers(), endpoint));
}
