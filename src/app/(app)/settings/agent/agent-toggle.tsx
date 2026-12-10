"use client";

import { useTranslations } from "next-intl";
import { setAgentEnabledAction } from "@/modules/agent/actions";
import { cn } from "@/shared/ui/cn";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

/**
 * The owner's on/off switch. Turning on needs the server's model key and a schedule — hours or always open
 * (Part 4c); else the switch is disabled and the page says why. Turning off is always possible. An empty
 * catalog asks first but is allowed.
 */
export function AgentToggle({
  enabled,
  configured,
  scheduled,
  activeItemCount,
}: {
  enabled: boolean;
  configured: boolean;
  scheduled: boolean;
  activeItemCount: number;
}) {
  const t = useTranslations("agentSettings");
  const { pending, run } = useCrmAction();
  const blocked = !enabled && (!configured || !scheduled);

  function toggle() {
    if (!enabled && activeItemCount === 0 && !window.confirm(t("confirmEmptyCatalog"))) return;
    run(() => setAgentEnabledAction(!enabled));
  }

  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p id="agent-switch-label" className="text-sm font-medium">
          {t("enabled")}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{enabled ? t("enabledOn") : t("enabledOff")}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby="agent-switch-label"
        disabled={pending || blocked}
        title={blocked ? t(configured ? "scheduleRequired" : "notConfigured") : undefined}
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
