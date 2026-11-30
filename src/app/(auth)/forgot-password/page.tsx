import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { ForgotPasswordForm } from "./forgot-password-form";

export default async function ForgotPasswordPage() {
  const t = await getTranslations();
  return (
    <AuthCard
      title={t("auth.forgot.title")}
      subtitle={t("auth.forgot.subtitle")}
      footer={
        <Link href="/sign-in" className="font-medium text-primary hover:underline">
          {t("common.backToSignIn")}
        </Link>
      }
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
