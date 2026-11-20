"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { cancelInvitationAction, inviteMemberAction, removeMemberAction } from "@/modules/workspaces/actions";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";

export function InviteForm() {
  const t = useTranslations();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    startTransition(async () => {
      const result = await inviteMemberAction(email);
      if (result.ok) {
        toast.success(t("members.invited"));
        formRef.current?.reset();
      } else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row" noValidate>
      <Label htmlFor="invite-email" className="sr-only">
        {t("common.email")}
      </Label>
      <Input id="invite-email" name="email" type="email" dir="ltr" required placeholder="name@example.com" className="h-10 flex-1 bg-white" />
      <Button type="submit" className="h-10" disabled={pending}>
        {pending ? t("common.loading") : t("members.invite")}
      </Button>
    </form>
  );
}

export function RowAction({ kind, id, confirmText }: { kind: "remove" | "cancel"; id: string; confirmText?: string }) {
  const t = useTranslations();
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState(false);

  function run() {
    if (confirmText && !window.confirm(confirmText)) return;
    startTransition(async () => {
      const result = kind === "remove" ? await removeMemberAction(id) : await cancelInvitationAction(id);
      if (result.ok) setDone(true);
      else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <Button variant="ghost" size="sm" onClick={run} disabled={pending || done} className="text-muted-foreground">
      {t(kind === "remove" ? "members.remove" : "members.cancel")}
    </Button>
  );
}
