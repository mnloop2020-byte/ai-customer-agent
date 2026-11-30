import { getTranslations } from "next-intl/server";
import { LanguageToggle } from "@/shared/ui/auth/language-toggle";

/** Frosted card used by every signed-out screen (sign in/up, verify, reset, onboarding, invitation). */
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
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-2 text-sm font-semibold text-ink-2">
        <span className="grid size-7 place-items-center rounded-lg bg-foreground text-background" aria-hidden>
          {t("name").charAt(0)}
        </span>
        {t("name")}
      </div>
      <main className="glass w-full max-w-[400px] rounded-[18px] p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-foreground">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </main>
      {footer && <div className="text-sm text-muted-foreground">{footer}</div>}
      <LanguageToggle />
    </div>
  );
}
