"use client";

import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";
import { cn } from "@/shared/ui/cn";

/**
 * Labelled input with an optional hint; `dir="ltr"` for emails/passwords keeps them readable in Arabic.
 * A password field gets a show/hide button; its wrapper is LTR so the button sits on the same side as the
 * input's end padding in both languages.
 */
export function Field({
  id,
  label,
  hint,
  className,
  type,
  ...input
}: React.ComponentProps<typeof Input> & { id: string; label: string; hint?: string }) {
  const t = useTranslations("common");
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";
  const field = (
    <Input
      id={id}
      type={isPassword && shown ? "text" : type}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className={cn("h-10 bg-white", isPassword && "pe-10")}
      {...input}
    />
  );
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {isPassword ? (
        <div className="relative" dir="ltr">
          {field}
          <button
            type="button"
            onClick={() => setShown((v) => !v)}
            aria-label={shown ? t("hidePassword") : t("showPassword")}
            aria-pressed={shown}
            aria-controls={id}
            className="absolute inset-y-0 end-0 grid w-10 place-items-center rounded-e-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          </button>
        </div>
      ) : (
        field
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Status line under a form. Errors are announced to screen readers. */
export function FormMessage({ tone, children }: { tone: "error" | "success"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-lg px-3 py-2 text-sm leading-6",
        tone === "error" ? "bg-attention-soft text-attention" : "bg-accent text-brand",
      )}
    >
      {children}
    </p>
  );
}

export function SubmitButton({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  const t = useTranslations("common");
  return (
    <Button type="submit" className="h-10 w-full" disabled={pending} aria-busy={pending}>
      {pending ? t("loading") : children}
    </Button>
  );
}
