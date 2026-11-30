"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { authClient } from "@/modules/identity/auth-client";
import { Field, FormMessage, SubmitButton } from "@/shared/ui/auth/form-parts";

export function SignInForm({ next }: { next: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    setPending(true);
    setMessage(null);

    const { error } = await authClient.signIn.email({ email, password });
    if (!error) {
      router.push(next);
      router.refresh();
      return;
    }

    if (error.status === 429) setMessage({ tone: "error", text: t("errors.RATE_LIMITED") });
    else if (error.code === "EMAIL_NOT_VERIFIED") {
      await authClient.sendVerificationEmail({ email, callbackURL: next });
      setMessage({ tone: "error", text: t("auth.signIn.unverified") });
    } else setMessage({ tone: "error", text: t("auth.signIn.wrong") });
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field id="email" name="email" type="email" autoComplete="email" dir="ltr" required label={t("common.email")} />
      <Field
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        dir="ltr"
        required
        label={t("common.password")}
      />
      <Link href="/forgot-password" className="-mt-1 justify-self-start text-sm text-primary hover:underline">
        {t("auth.signIn.forgot")}
      </Link>
      {message && <FormMessage tone={message.tone}>{message.text}</FormMessage>}
      <SubmitButton pending={pending}>{t("auth.signIn.submit")}</SubmitButton>
    </form>
  );
}
