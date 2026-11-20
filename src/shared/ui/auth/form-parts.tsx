"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";
import { cn } from "@/shared/ui/cn";

/** Labelled input with an optional hint; `dir="ltr"` for emails/passwords keeps them readable in Arabic. */
export function Field({
  id,
  label,
  hint,
  className,
  ...input
}: React.ComponentProps<typeof Input> & { id: string; label: string; hint?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} className="h-10 bg-white" {...input} />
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
        tone === "error" ? "bg-attention-soft text-attention" : "bg-accent text-primary",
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
