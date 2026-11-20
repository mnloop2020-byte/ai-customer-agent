"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { setLocale } from "@/modules/identity/set-locale";
import { SUPPORTED_LOCALES } from "@/shared/i18n/config";
import { cn } from "@/shared/ui/cn";

/** Compact language choice for signed-out screens. */
export function LanguageToggle() {
  const t = useTranslations("language");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div role="group" aria-label={t("label")} className="flex gap-1 rounded-full bg-white/60 p-1 text-xs">
      {SUPPORTED_LOCALES.map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          disabled={pending}
          aria-pressed={code === locale}
          onClick={() =>
            startTransition(async () => {
              await setLocale(code);
              router.refresh();
            })
          }
          className={cn(
            "rounded-full px-3 py-1 text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            code === locale && "bg-white text-foreground shadow-sm",
          )}
        >
          {t(code)}
        </button>
      ))}
    </div>
  );
}
