"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { authClient } from "@/modules/identity/auth-client";
import { Field, FormMessage, SubmitButton } from "@/shared/ui/auth/form-parts";

/** Always shows the same confirmation, whether or not the email exists (no account enumeration). */
export function ForgotPasswordForm() {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<"sent" | "limited" | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setPending(true);
    const { error } = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setResult(error?.status === 429 ? "limited" : "sent");
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field id="email" name="email" type="email" autoComplete="email" dir="ltr" required label={t("common.email")} />
      {result === "sent" && <FormMessage tone="success">{t("auth.forgot.sent")}</FormMessage>}
      {result === "limited" && <FormMessage tone="error">{t("errors.RATE_LIMITED")}</FormMessage>}
      <SubmitButton pending={pending}>{t("auth.forgot.submit")}</SubmitButton>
    </form>
  );
}
