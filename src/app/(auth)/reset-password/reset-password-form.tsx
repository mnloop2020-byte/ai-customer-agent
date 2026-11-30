"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { authClient } from "@/modules/identity/auth-client";
import { Field, FormMessage, SubmitButton } from "@/shared/ui/auth/form-parts";

const MIN_PASSWORD = 10;

export function ResetPasswordForm({ token }: { token: string }) {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<"idle" | "done" | "tooShort" | "invalid">("idle");

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const newPassword = String(new FormData(event.currentTarget).get("password") ?? "");
    if (newPassword.length < MIN_PASSWORD) return setState("tooShort");
    setPending(true);
    const { error } = await authClient.resetPassword({ newPassword, token });
    setState(error ? "invalid" : "done");
    setPending(false);
  }

  if (state === "done") {
    return (
      <div className="grid gap-4">
        <FormMessage tone="success">{t("auth.reset.done")}</FormMessage>
        <Link href="/sign-in" className="text-sm font-medium text-primary hover:underline">
          {t("common.backToSignIn")}
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field
        id="password"
        name="password"
        type="password"
        autoComplete="new-password"
        dir="ltr"
        minLength={MIN_PASSWORD}
        required
        label={t("common.password")}
        hint={t("auth.signUp.passwordHint")}
      />
      {state === "tooShort" && <FormMessage tone="error">{t("auth.signUp.passwordTooShort")}</FormMessage>}
      {state === "invalid" && <FormMessage tone="error">{t("auth.reset.invalid")}</FormMessage>}
      <SubmitButton pending={pending}>{t("auth.reset.submit")}</SubmitButton>
    </form>
  );
}
