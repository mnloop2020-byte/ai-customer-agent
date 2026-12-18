import { Readex_Pro } from "next/font/google";
import { getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/shared/ui/auth/language-toggle";
import { NightPanel } from "@/shared/ui/auth/night-panel";
import { cn } from "@/shared/ui/cn";

// Signed-out screens only (docs/superpowers/specs/2026-12-11-sign-in-design.md); the app keeps IBM Plex Sans Arabic.
const readex = Readex_Pro({ subsets: ["arabic", "latin"], variable: "--font-readex", display: "swap" });

/** Layout of every signed-out screen (sign in/up, verify, reset, onboarding, invitation): form + night panel. */
export async function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const t = await getTranslations("app");
  const name = t("name");
  return (
    <div className={cn(readex.variable, "auth-night grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]")}>
      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center gap-2.5 bg-night px-6 py-4 text-sm font-semibold text-night-ink lg:bg-transparent lg:px-12 lg:pt-10 lg:text-ink-2">
          <span
            className="grid size-8 place-items-center rounded-lg bg-dawn text-base font-bold text-dawn-ink"
            aria-hidden
          >
            {name.charAt(0)}
          </span>
          {name}
        </header>
        <main className="flex flex-1 flex-col justify-center px-6 py-10 sm:px-12">
          <div className="mx-auto w-full max-w-[380px]">
            <h1 className="text-[1.75rem] leading-tight font-semibold text-foreground">{title}</h1>
            {subtitle && <p className="mt-2 text-[0.95rem] leading-7 text-muted-foreground">{subtitle}</p>}
            <div className="mt-8">{children}</div>
            {footer && <div className="mt-8 text-sm text-muted-foreground">{footer}</div>}
          </div>
        </main>
        <div className="flex justify-center px-6 pb-8 lg:justify-start lg:px-12">
          <LanguageToggle />
        </div>
      </div>
      <NightPanel className="hidden lg:flex" />
    </div>
  );
}
