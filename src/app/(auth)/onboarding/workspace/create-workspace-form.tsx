"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { WORKSPACE_TEMPLATES } from "@/modules/crm/templates";
import { createWorkspaceAction } from "@/modules/workspaces/actions";
import { SUPPORTED_LOCALES } from "@/shared/i18n/config";
import { Field, FormMessage, SubmitButton } from "@/shared/ui/auth/form-parts";
import { Label } from "@/shared/ui/components/label";

const selectClass =
  "h-10 w-full rounded-lg border border-input bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring";

export function CreateWorkspaceForm({ countries }: { countries: Array<{ code: string; name: string }> }) {
  const t = useTranslations();
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    // On success the server action redirects to the dashboard; it only returns on failure.
    const result = await createWorkspaceAction({
      name: String(form.get("name") ?? "").trim(),
      country: String(form.get("country") ?? "SA"),
      defaultLocale: String(form.get("defaultLocale")) === "en" ? "en" : "ar",
      template: String(form.get("template") ?? "GENERAL"),
    });
    if (!result.ok) {
      setError(t(`errors.${result.code}`));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <Field
        id="name"
        name="name"
        required
        minLength={2}
        maxLength={80}
        autoComplete="organization"
        label={t("onboarding.workspaceName")}
        placeholder={t("onboarding.workspaceNamePlaceholder")}
      />
      <div className="grid gap-1.5">
        <Label htmlFor="template">{t("onboarding.businessType")}</Label>
        <select id="template" name="template" defaultValue="GENERAL" className={selectClass} aria-describedby="template-hint">
          {WORKSPACE_TEMPLATES.map((code) => (
            <option key={code} value={code}>
              {t(`templates.${code}`)}
            </option>
          ))}
        </select>
        <p id="template-hint" className="text-xs text-muted-foreground">
          {t("onboarding.businessTypeHint")}
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="country">{t("onboarding.country")}</Label>
        <select id="country" name="country" defaultValue="SA" className={selectClass}>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="defaultLocale">{t("onboarding.defaultLanguage")}</Label>
        <select id="defaultLocale" name="defaultLocale" defaultValue={locale} className={selectClass}>
          {SUPPORTED_LOCALES.map((code) => (
            <option key={code} value={code}>
              {t(`language.${code}`)}
            </option>
          ))}
        </select>
      </div>
      {error && <FormMessage tone="error">{error}</FormMessage>}
      <SubmitButton pending={pending}>{t("onboarding.submit")}</SubmitButton>
    </form>
  );
}
