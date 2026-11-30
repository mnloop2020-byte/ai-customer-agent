import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { isGoogleEnabled } from "@/modules/identity/google";
import { env } from "@/shared/config/env";
import { safeNextPath } from "@/shared/security/safe-next";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { GoogleButton } from "@/shared/ui/auth/google-button";
import { SignInForm } from "./sign-in-form";

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getTranslations("auth.signIn");
  const next = safeNextPath((await searchParams).next);
  const signUpHref = next === "/" ? "/sign-up" : `/sign-up?next=${encodeURIComponent(next)}`;

  return (
    <AuthCard
      title={t("title")}
      subtitle={t("subtitle")}
      footer={
        <>
          {t("noAccount")}{" "}
          <Link href={signUpHref} className="font-medium text-primary hover:underline">
            {t("signUpLink")}
          </Link>
        </>
      }
    >
      <div className="grid gap-4">
        {isGoogleEnabled(env) && <GoogleButton next={next} />}
        <SignInForm next={next} />
      </div>
    </AuthCard>
  );
}
