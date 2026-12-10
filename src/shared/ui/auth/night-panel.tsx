import { getTranslations } from "next-intl/server";
import { cn } from "@/shared/ui/cn";

const RISE = "motion-safe:animate-[auth-rise_0.5s_ease-out_both]";
// Timeline (s): customer asks 0.4 → "typing…" 1.2–2.4 → the assistant answers 2.4 → customer thanks 3.6.
const AT = { ask: 0.4, typing: 1.2, answer: 2.4, thanks: 3.6 };

function Bubble({ from, delay, children }: { from: "customer" | "agent"; delay: number; children: React.ReactNode }) {
  return (
    <div
      style={{ animationDelay: `${delay}s` }}
      className={cn(
        "max-w-[80%] rounded-2xl px-4 py-2.5 text-[0.95rem] leading-7",
        RISE,
        from === "customer" ? "self-start rounded-ss-sm bg-white/10" : "self-end rounded-se-sm bg-dawn text-dawn-ink",
      )}
    >
      {children}
    </div>
  );
}

/**
 * Decorative side of the signed-out screens: a night-time WhatsApp chat answered by the assistant. The messages
 * play once on load (CSS only; with reduced motion they are simply shown and "typing…" is skipped).
 * Hidden from screen readers.
 */
export async function NightPanel({ className }: { className?: string }) {
  const t = await getTranslations("auth.panel");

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
        <p className="mt-3 mb-8 text-lg opacity-75">{t("caption")}</p>

        <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-4 backdrop-blur-sm">
          {/* chat header, as on a phone */}
          <div className="mb-4 flex items-center gap-3 border-b border-white/10 pb-3">
            <span className="grid size-10 place-items-center rounded-full bg-white/15 font-semibold">
              {t("business").charAt(0)}
            </span>
            <div className="leading-tight">
              <p className="font-semibold">{t("business")}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs opacity-70">
                <span className="size-1.5 rounded-full bg-emerald-400" />
                {t("online")}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <Bubble from="customer" delay={AT.ask}>
              {t("customer1")}
              <span className="mt-1 block text-xs opacity-65">{t("channel")}</span>
            </Bubble>

            {/* "typing…" and the reply share one cell, so the reply takes its place without a jump */}
            <div className="grid">
              <div
                style={{ animationDelay: `${AT.typing}s`, animationDuration: `${AT.answer - AT.typing}s` }}
                className="hidden items-center gap-1 self-end justify-self-end rounded-2xl rounded-se-sm bg-white/10 px-4 py-3.5 [grid-area:1/1] motion-safe:flex motion-safe:animate-[auth-typing_1s_ease-out_both]"
              >
                {[0, 0.15, 0.3].map((d) => (
                  <span
                    key={d}
                    style={{ animationDelay: `${d}s` }}
                    className="size-1.5 rounded-full bg-night-ink motion-safe:animate-[auth-dot_0.9s_ease-in-out_infinite]"
                  />
                ))}
              </div>
              <div className="flex flex-col [grid-area:1/1]">
                <Bubble from="agent" delay={AT.answer}>
                  {t("agent1")}
                  <span className="mt-1 block text-xs opacity-65">{t("agentName")}</span>
                </Bubble>
              </div>
            </div>

            <Bubble from="customer" delay={AT.thanks}>
              {t("customer2")}
            </Bubble>
          </div>
        </div>
      </div>
    </aside>
  );
}
