"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { authClient } from "@/modules/identity/auth-client";
import { FormMessage } from "@/shared/ui/auth/form-parts";
import { Button } from "@/shared/ui/components/button";

export function ResendVerification({ email, next }: { email: string; next: string }) {
  const t = useTranslations();
  const [state, setState] = useState<"idle" | "pending" | "sent" | "limited">("idle");

  async function resend() {
    setState("pending");
    const { error } = await authClient.sendVerificationEmail({ email, callbackURL: next });
    setState(error?.status === 429 ? "limited" : "sent");
  }

  return (
    <div className="grid gap-3">
      {state === "sent" && <FormMessage tone="success">{t("auth.verify.resent")}</FormMessage>}
      {state === "limited" && <FormMessage tone="error">{t("errors.RATE_LIMITED")}</FormMessage>}
      <Button variant="outline" className="h-10 w-full" onClick={resend} disabled={state === "pending"}>
        {state === "pending" ? t("common.loading") : t("auth.verify.resend")}
      </Button>
    </div>
  );
}
