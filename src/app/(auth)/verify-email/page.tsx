import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { safeNextPath } from "@/shared/security/safe-next";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { ResendVerification } from "./resend-verification";

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getTranslations();
  const params = await searchParams;
  const email = typeof params.email === "string" ? params.email.trim() : "";
  const next = safeNextPath(params.next);

  return (
    <AuthCard
      title={t("auth.verify.title")}
      // U+2068/U+2069 isolate the (left-to-right) email inside a possibly right-to-left sentence.
      subtitle={email ? t("auth.verify.body", { email: `⁨${email}⁩` }) : t("auth.verify.bodyNoEmail")}
      footer={
        <Link href="/sign-in" className="font-medium text-primary hover:underline">
          {t("common.backToSignIn")}
        </Link>
      }
    >
      {email && <ResendVerification email={email} next={next} />}
    </AuthCard>
  );
}
