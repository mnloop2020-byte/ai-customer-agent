"use client";

import { Copy, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { setWebChatEnabledAction } from "@/modules/messaging/actions";
import { Button } from "@/shared/ui/components/button";
import { cn } from "@/shared/ui/cn";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

/** The owner's on/off switch. Turning it on asks first: anyone with the link can then message you. */
export function WebChatToggle({ enabled }: { enabled: boolean }) {
  const t = useTranslations("webChatSettings");
  const { pending, run } = useCrmAction();

  function toggle() {
    if (!enabled && !window.confirm(t("confirmEnable"))) return;
    run(() => setWebChatEnabledAction(!enabled));
  }

  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p id="webchat-switch-label" className="text-sm font-medium">
          {t("enabled")}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{enabled ? t("enabledOn") : t("enabledOff")}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby="webchat-switch-label"
        disabled={pending}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
          enabled ? "bg-primary" : "bg-black/15",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "size-5 rounded-full bg-white shadow-sm transition-transform",
            enabled ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0",
          )}
        />
      </button>
    </div>
  );
}

/** The public chat link with copy and open buttons (owner and staff). */
export function CopyLink({ url }: { url: string }) {
  const t = useTranslations("webChatSettings");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("copied"));
    } catch {
      // Clipboard blocked (e.g. an insecure origin): the link stays selectable in the field.
    }
  }

  return (
    <div className="grid gap-1.5">
      <label htmlFor="webchat-url" className="text-sm font-medium">
        {t("link")}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="webchat-url"
          readOnly
          value={url}
          dir="ltr"
          onFocus={(event) => event.currentTarget.select()}
          className="h-9 min-w-0 flex-1 rounded-lg border border-black/10 bg-white px-2.5 text-sm text-ink-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <Button type="button" variant="outline" className="h-9 bg-white" onClick={copy}>
          <Copy aria-hidden />
          {t("copy")}
        </Button>
        <Button asChild variant="ghost" className="h-9">
          <a href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden className="rtl:-scale-x-100" />
            {t("open")}
          </a>
        </Button>
      </div>
    </div>
  );
}
