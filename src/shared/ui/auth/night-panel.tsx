import { getTranslations } from "next-intl/server";
import { cn } from "@/shared/ui/cn";

/**
 * Decorative side of the signed-out screens: a night-time WhatsApp-style exchange answered by the assistant.
 * The messages rise in once on load (CSS only; none under prefers-reduced-motion). Hidden from screen readers.
 */
export async function NightPanel({ className }: { className?: string }) {
  const t = await getTranslations("auth.panel");
  const messages = [
    { from: "customer", text: t("customer1"), meta: t("channel") },
    { from: "agent", text: t("agent1"), meta: t("agentName") },
    { from: "customer", text: t("customer2") },
  ] as const;

  return (
    <aside
      aria-hidden
      className={cn(
        "relative flex-col justify-center overflow-hidden bg-night px-14 py-16 text-night-ink",
        "bg-[radial-gradient(120%_90%_at_20%_0%,var(--night-2)_0%,var(--night)_55%,#0c1129_100%)]",
        className,
      )}
    >
      {/* dawn glow on the horizon */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-[radial-gradient(70%_100%_at_50%_100%,rgba(244,166,42,0.16),transparent)]" />
      <div className="relative mx-auto w-full max-w-[460px]">
        <p className="text-7xl font-light tracking-tight">
          <bdi dir="ltr">{t("time")}</bdi>
          <span className="ms-2 text-xl opacity-70">{t("meridiem")}</span>
        </p>
        <p className="mt-3 mb-10 text-lg opacity-75">{t("caption")}</p>
        <div className="flex flex-col gap-3">
          {messages.map((m, i) => (
            <div
              key={i}
              style={{ animationDelay: `${0.4 + i * 1}s` }}
              className={cn(
                "max-w-[80%] rounded-2xl px-4 py-2.5 text-[0.95rem] leading-7",
                "motion-safe:animate-[auth-rise_0.5s_ease-out_both]",
                m.from === "customer"
                  ? "self-start rounded-ss-sm bg-white/10"
                  : "self-end rounded-se-sm bg-dawn text-dawn-ink",
              )}
            >
              {m.text}
              {"meta" in m && <span className="mt-1 block text-xs opacity-65">{m.meta}</span>}
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
