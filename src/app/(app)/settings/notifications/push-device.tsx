"use client";

import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { hasMyPushSubscriptionAction, sendTestPushAction } from "@/modules/notifications/actions";
import { Button } from "@/shared/ui/components/button";
import { Switch } from "@/shared/ui/components/switch";
import { currentEndpoint, disablePushOnThisDevice, enablePushOnThisDevice, pushSupport } from "@/shared/ui/push/client";
import { useSoundEnabled, writeSoundEnabled } from "@/shared/ui/push/sound-setting";

/** What the section shows: a message for each case where Push cannot work, or the switch ("ready"). */
type DeviceState =
  | { kind: "loading" | "not-available" | "unsupported" | "ios-needs-install" | "blocked" }
  | { kind: "ready"; on: boolean; endpoint: string | null };

const SECTION = "grid gap-4 rounded-xl border border-black/7 bg-white/70 p-5";

/** Push on this device for the active workspace, with a test button and the cases where it cannot work. */
export function PushDevice({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const t = useTranslations("notificationSettings.device");
  const tErrors = useTranslations("errors");
  const [state, setState] = useState<DeviceState>({ kind: "loading" });
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: DeviceState = await (async () => {
        if (!vapidPublicKey) return { kind: "not-available" };
        const support = pushSupport();
        if (support !== "supported") return { kind: support };
        if (Notification.permission === "denied") return { kind: "blocked" };
        const endpoint = await currentEndpoint();
        if (!endpoint || Notification.permission !== "granted") return { kind: "ready", on: false, endpoint };
        const has = await hasMyPushSubscriptionAction(endpoint);
        return { kind: "ready", on: has.ok && has.value, endpoint };
      })();
      if (!cancelled) setState(next);
    })().catch(() => !cancelled && setState({ kind: "unsupported" }));
    return () => {
      cancelled = true;
    };
  }, [vapidPublicKey]);

  function toggle(next: boolean) {
    if (!vapidPublicKey) return;
    startTransition(async () => {
      try {
        if (next) {
          const result = await enablePushOnThisDevice(vapidPublicKey);
          if (result === "denied") {
            // "denied": blocked for good; "default": the prompt was dismissed and can be asked again.
            return setState(Notification.permission === "denied" ? { kind: "blocked" } : { kind: "ready", on: false, endpoint: null });
          }
          if (!result.ok) return void toast.error(tErrors(result.code));
          setState({ kind: "ready", on: true, endpoint: await currentEndpoint() });
          toast.success(t("enabled"));
        } else {
          const result = await disablePushOnThisDevice();
          if (!result.ok) return void toast.error(tErrors(result.code));
          setState({ kind: "ready", on: false, endpoint: await currentEndpoint() });
          toast.success(t("disabled"));
        }
      } catch {
        toast.error(tErrors("INTERNAL"));
      }
    });
  }

  function sendTest() {
    if (state.kind !== "ready" || !state.endpoint) return;
    const endpoint = state.endpoint;
    startTransition(async () => {
      const result = await sendTestPushAction(endpoint);
      if (!result.ok) return void toast.error(tErrors(result.code));
      if (result.value.delivered) toast.success(t("testSent"));
      else {
        toast.error(t("testGone"));
        setState({ kind: "ready", on: false, endpoint });
      }
    });
  }

  return (
    <section className={SECTION} aria-labelledby="push-device-title">
      <h2 id="push-device-title" className="text-sm font-semibold">
        {t("title")}
      </h2>
      {state.kind === "ready" ? (
        <>
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <p id="push-switch-label" className="text-sm font-medium">
                {t("label")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{state.on ? t("on") : t("off")}</p>
            </div>
            <Switch checked={state.on} onChange={toggle} labelledBy="push-switch-label" disabled={pending} />
          </div>
          {state.on && (
            <div>
              <Button type="button" variant="outline" className="h-9 bg-white" onClick={sendTest} disabled={pending}>
                <Send aria-hidden className="rtl:-scale-x-100" />
                {t("test")}
              </Button>
            </div>
          )}
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {state.kind === "loading" && t("loading")}
          {state.kind === "not-available" && t("notAvailable")}
          {state.kind === "unsupported" && t("unsupported")}
          {state.kind === "ios-needs-install" && t("iosHint")}
          {state.kind === "blocked" && t("blocked")}
        </p>
      )}
    </section>
  );
}

/** The in-app alert sound for this browser (localStorage, default on). */
export function SoundToggle() {
  const t = useTranslations("notificationSettings.sound");
  const enabled = useSoundEnabled();

  return (
    <section className={SECTION} aria-labelledby="sound-title">
      <h2 id="sound-title" className="text-sm font-semibold">
        {t("title")}
      </h2>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p id="sound-switch-label" className="text-sm font-medium">
            {t("label")}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("hint")}</p>
        </div>
        <Switch
          checked={enabled}
          labelledBy="sound-switch-label"
          onChange={writeSoundEnabled}
        />
      </div>
    </section>
  );
}
