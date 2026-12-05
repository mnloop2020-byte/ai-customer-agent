"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { saveMyNotificationSettingsAction } from "@/modules/notifications/actions";
import type { OutsideHours } from "@/modules/notifications/preferences";
import { Switch } from "@/shared/ui/components/switch";
import { cn } from "@/shared/ui/cn";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Settings = { emailEnabled: boolean; outsideHours: OutsideHours };

const SECTION = "grid gap-4 rounded-xl border border-black/7 bg-white/70 p-5";

/** First-strong isolate (U+2068 … U+2069): a Latin address keeps its order inside an Arabic sentence. */
const isolate = (value: string) => String.fromCharCode(0x2068) + value + String.fromCharCode(0x2069);

/** Email on/off (with the address) and how Push looks outside working hours. Saved on each change. */
export function EmailAndHoursForm({ initial, email }: { initial: Settings; email: string }) {
  const t = useTranslations("notificationSettings");
  const [settings, setSettings] = useState(initial);
  const { pending, run } = useCrmAction();

  function save(next: Settings) {
    const previous = settings;
    setSettings(next);
    run(
      async () => {
        const result = await saveMyNotificationSettingsAction(next);
        if (!result.ok) setSettings(previous);
        return result;
      },
      () => toast.success(t("email.saved")),
    );
  }

  const options: Array<{ value: OutsideHours; label: string; hint: string }> = [
    { value: "SILENT", label: t("hours.silent"), hint: t("hours.silentHint") },
    { value: "VIBRATE", label: t("hours.vibrate"), hint: t("hours.vibrateHint") },
  ];

  return (
    <>
      <section className={SECTION} aria-labelledby="email-title">
        <h2 id="email-title" className="text-sm font-semibold">
          {t("email.title")}
        </h2>
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p id="email-switch-label" className="text-sm font-medium">
              {t("email.label")}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {t("email.to", { email: isolate(email) })}
            </p>
          </div>
          <Switch
            checked={settings.emailEnabled}
            onChange={(emailEnabled) => save({ ...settings, emailEnabled })}
            labelledBy="email-switch-label"
            disabled={pending}
          />
        </div>
      </section>

      <section className={SECTION} aria-labelledby="hours-title">
        <h2 id="hours-title" className="text-sm font-semibold">
          {t("hours.title")}
        </h2>
        <div role="radiogroup" aria-labelledby="hours-title" className="grid gap-2 sm:grid-cols-2">
          {options.map((option) => {
            const selected = settings.outsideHours === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={pending}
                onClick={() => !selected && save({ ...settings, outsideHours: option.value })}
                className={cn(
                  "grid gap-0.5 rounded-lg border px-3 py-2.5 text-start transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
                  selected ? "border-primary bg-accent" : "border-black/10 bg-white hover:bg-black/3",
                )}
              >
                <span className="text-sm font-medium">{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.hint}</span>
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">{t("hours.note")}</p>
      </section>
    </>
  );
}
