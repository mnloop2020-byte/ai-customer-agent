"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { authClient } from "@/modules/identity/auth-client";
import { Field, FormMessage, SubmitButton } from "@/shared/ui/auth/form-parts";

const MIN_PASSWORD = 10;

export function SignUpForm({ next }: { next: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");

    if (password.length < MIN_PASSWORD) return setError(t("auth.signUp.passwordTooShort"));
    if (!name || !email) return setError(t("errors.VALIDATION"));

    setPending(true);
    setError(null);
    // After the email link is opened, Better Auth signs the user in and returns them to `next`.
    const result = await authClient.signUp.email({ name, email, password, callbackURL: next });
    if (result.error) {
      setPending(false);
      return setError(t(result.error.status === 429 ? "errors.RATE_LIMITED" : "errors.VALIDATION"));
    }
    router.push(`/verify-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(next)}`);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field id="name" name="name" autoComplete="name" required label={t("common.name")} />
      <Field id="email" name="email" type="email" autoComplete="email" dir="ltr" required label={t("common.email")} />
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
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <SubmitButton pending={pending}>{t("auth.signUp.submit")}</SubmitButton>
    </form>
  );
}
