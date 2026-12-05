"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { acceptInvitationAction } from "@/modules/workspaces/actions";
import { FormMessage } from "@/shared/ui/auth/form-parts";
import { signOutThisDevice } from "@/shared/ui/auth/sign-out";
import { Button } from "@/shared/ui/components/button";

export function InviteActions({ invitationId, mode }: { invitationId: string; mode: "accept" | "signOut" }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setPending(true);
    // On success the server action redirects to the dashboard; it only returns on failure.
    const result = await acceptInvitationAction(invitationId);
    if (!result.ok) {
      setError(t(`errors.${result.code}`));
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    await signOutThisDevice();
    router.push(`/sign-in?next=${encodeURIComponent(`/invite/${invitationId}`)}`);
    router.refresh();
  }

  return (
    <div className="grid gap-3">
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <Button
        className="h-10 w-full"
        variant={mode === "accept" ? "default" : "outline"}
        disabled={pending}
        onClick={mode === "accept" ? accept : signOut}
      >
        {pending ? t("common.loading") : mode === "accept" ? t("invite.accept") : t("common.signOut")}
      </Button>
    </div>
  );
}
