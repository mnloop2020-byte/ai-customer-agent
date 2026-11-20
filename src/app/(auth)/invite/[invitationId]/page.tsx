import Link from "next/link";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { auth } from "@/modules/identity/auth";
import { getInvitationPreview } from "@/modules/workspaces/members";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { FormMessage } from "@/shared/ui/auth/form-parts";
import { buttonVariants } from "@/shared/ui/components/button";
import { InviteActions } from "./invite-actions";

const LTR_ISOLATE = (value: string) => `⁨${value}⁩`;

export default async function InvitePage({ params }: { params: Promise<{ invitationId: string }> }) {
  const { invitationId } = await params;
  const t = await getTranslations("invite");
  const preview = await getInvitationPreview(invitationId);

  if (preview.state === "unavailable") {
    return (
      <AuthCard title={t("title")}>
        <FormMessage tone="error">{t("unavailable")}</FormMessage>
      </AuthCard>
    );
  }

  const session = await auth.api.getSession({ headers: await headers() });
  const here = encodeURIComponent(`/invite/${invitationId}`);
  const sameAccount = session?.user.email.toLowerCase() === preview.email.toLowerCase();

  return (
    <AuthCard
      title={t("title")}
      subtitle={t.rich("body", {
        inviterName: preview.inviterName,
        workspaceName: preview.workspaceName,
        name: (chunks) => <bdi className="font-medium text-foreground">{chunks}</bdi>,
      })}
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">{t("forEmail", { email: LTR_ISOLATE(preview.email) })}</p>
        {!session && (
          <div className="grid gap-2">
            <Link href={`/sign-in?next=${here}`} className={buttonVariants({ className: "h-10 w-full" })}>
              {t("signInToAccept")}
            </Link>
            <Link href={`/sign-up?next=${here}`} className={buttonVariants({ variant: "outline", className: "h-10 w-full" })}>
              {t("signUpToAccept")}
            </Link>
          </div>
        )}
        {session && sameAccount && <InviteActions invitationId={invitationId} mode="accept" />}
        {session && !sameAccount && (
          <>
            <FormMessage tone="error">{t("wrongAccount", { current: LTR_ISOLATE(session.user.email) })}</FormMessage>
            <InviteActions invitationId={invitationId} mode="signOut" />
          </>
        )}
      </div>
    </AuthCard>
  );
}
