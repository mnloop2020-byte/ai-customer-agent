import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { FormMessage } from "@/shared/ui/auth/form-parts";
import { ResetPasswordForm } from "./reset-password-form";

/** Better Auth redirects here from the email link with ?token=… or ?error=INVALID_TOKEN. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getTranslations();
  const params = await searchParams;
  const token = typeof params.token === "string" && !params.error ? params.token : null;

  return (
    <AuthCard title={t("auth.reset.title")}>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="grid gap-4">
          <FormMessage tone="error">{t("auth.reset.invalid")}</FormMessage>
          <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">
            {t("auth.reset.requestNew")}
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
