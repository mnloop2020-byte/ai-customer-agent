"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { createContactAction } from "@/modules/crm/actions";
import { Field, FormMessage } from "@/shared/ui/auth/form-parts";
import { Button } from "@/shared/ui/components/button";

type Problem = { kind: "duplicate"; existingId?: string } | { kind: "message"; text: string };

export function NewCustomerForm() {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setProblem(null);
    // On success the server action redirects to the new customer's page; it only returns on failure.
    const result = await createContactAction({
      displayName: String(form.get("displayName") ?? ""),
      phone: String(form.get("phone") ?? ""),
      email: String(form.get("email") ?? ""),
      marketingConsent: form.get("marketingConsent") === "on",
    });
    if (!result.ok) {
      if (result.code === "CONFLICT") setProblem({ kind: "duplicate", existingId: result.existingId });
      else if (result.code === "VALIDATION") setProblem({ kind: "message", text: t("newCustomer.invalid") });
      else setProblem({ kind: "message", text: t(`errors.${result.code}`) });
      setPending(false);
    }
  }

  const optional = ` (${t("newCustomer.optional")})`;
  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field id="displayName" name="displayName" required maxLength={120} autoComplete="off" label={t("newCustomer.name")} />
      <Field
        id="phone"
        name="phone"
        type="tel"
        dir="ltr"
        inputMode="tel"
        autoComplete="off"
        maxLength={40}
        label={t("newCustomer.phone") + optional}
        hint={t("newCustomer.phoneHint")}
      />
      <Field id="email" name="email" type="email" dir="ltr" autoComplete="off" maxLength={254} label={t("newCustomer.email") + optional} />

      <div className="flex items-start gap-2.5 rounded-lg border border-black/7 bg-white/60 p-3">
        <input
          id="marketingConsent"
          name="marketingConsent"
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-primary"
          aria-describedby="marketingConsent-hint"
        />
        <div className="grid gap-0.5">
          <label htmlFor="marketingConsent" className="text-sm font-medium">
            {t("newCustomer.consent")}
          </label>
          <p id="marketingConsent-hint" className="text-xs text-muted-foreground">
            {t("newCustomer.consentHint")}
          </p>
        </div>
      </div>

      {problem?.kind === "duplicate" && (
        <FormMessage tone="error">
          {t("newCustomer.duplicate")}{" "}
          {problem.existingId && (
            <Link href={`/customers/${problem.existingId}`} className="font-semibold underline underline-offset-2">
              {t("newCustomer.openExisting")}
            </Link>
          )}
        </FormMessage>
      )}
      {problem?.kind === "message" && <FormMessage tone="error">{problem.text}</FormMessage>}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="h-10 px-5" disabled={pending} aria-busy={pending}>
          {pending ? t("common.loading") : t("newCustomer.submit")}
        </Button>
        <Button asChild variant="ghost" className="h-10 px-4">
          <Link href="/customers">{t("newCustomer.cancel")}</Link>
        </Button>
      </div>
    </form>
  );
}
