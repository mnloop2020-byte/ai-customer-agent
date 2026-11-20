import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { isGoogleEnabled } from "@/modules/identity/google";
import { env } from "@/shared/config/env";
import { safeNextPath } from "@/shared/security/safe-next";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { GoogleButton } from "@/shared/ui/auth/google-button";
import { SignUpForm } from "./sign-up-form";

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getTranslations("auth.signUp");
  const next = safeNextPath((await searchParams).next);
  const signInHref = next === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`;

  return (
    <AuthCard
      title={t("title")}
      subtitle={t("subtitle")}
      footer={
        <>
          {t("haveAccount")}{" "}
          <Link href={signInHref} className="font-medium text-primary hover:underline">
            {t("signInLink")}
          </Link>
        </>
      }
    >
      <div className="grid gap-4">
        {isGoogleEnabled(env) && <GoogleButton next={next} />}
        <SignUpForm next={next} />
      </div>
    </AuthCard>
  );
}
