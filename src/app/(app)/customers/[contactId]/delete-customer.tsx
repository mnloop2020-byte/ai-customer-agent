"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { contactDeletionSummaryAction, deleteContactAction } from "@/modules/crm/actions";
import type { DeletionSummary } from "@/modules/crm/erase";
import { nameMatches } from "@/modules/crm/name-match";
import type { ActionFailure } from "@/shared/errors/action-result";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/shared/ui/components/alert-dialog";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";

/** "Delete customer" and its confirmation. Shown to the owner only; the server checks again (crm/erase.ts). */
export function DeleteCustomer({ contactId, name, timeZone }: { contactId: string; name: string; timeZone: string }) {
  const t = useTranslations("customer.delete");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<DeletionSummary | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<ActionFailure["code"] | null>(null);
  const [pending, startTransition] = useTransition();
  const opening = useRef(0); // an answer for a dialog closed meanwhile is ignored

  function onOpenChange(next: boolean) {
    if (pending) return; // the deletion is running: its answer must be seen
    setOpen(next);
    const current = ++opening.current;
    if (!next) return;
    setSummary(null);
    setTyped("");
    setError(null);
    contactDeletionSummaryAction(contactId)
      .then((result) => {
        if (current !== opening.current) return;
        if (result.ok) setSummary(result.value);
        else setError(result.code);
      })
      .catch(() => {
        if (current === opening.current) setError("INTERNAL");
      });
  }

  function onConfirm() {
    setError(null);
    startTransition(async () => {
      const result = await deleteContactAction(contactId, typed).catch((): ActionFailure => ({ ok: false, code: "INTERNAL" }));
      if (!result.ok) return setError(result.code);
      toast.success(t("done"));
      // This page no longer exists: leave it out of the history, and drop every cached page that showed the customer.
      router.replace("/customers");
      router.refresh();
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button variant="destructive" className="h-9">
          <Trash2 aria-hidden />
          {t("button")}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(NAME_FIELD)?.focus();
        }}
      >
        <AlertDialogTitle>{t("title")}</AlertDialogTitle>
        <AlertDialogDescription>{t("warning")}</AlertDialogDescription>
        <DeleteCustomerBody
          name={name}
          timeZone={timeZone}
          summary={summary}
          typed={typed}
          error={error}
          pending={pending}
          onType={setTyped}
          onCancel={() => onOpenChange(false)}
          onConfirm={onConfirm}
        />
      </AlertDialogContent>
    </AlertDialog>
  );
}

const NAME_FIELD = "delete-customer-name";

/** What the confirmation shows, without its state. */
export function DeleteCustomerBody(props: {
  name: string;
  timeZone: string;
  /** null while loading, or when it could not be loaded (then `error` says so). */
  summary: DeletionSummary | null;
  typed: string;
  error: ActionFailure["code"] | null;
  pending: boolean;
  onType: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { name, timeZone, summary, typed, error, pending } = props;
  const t = useTranslations("customer.delete");
  const tCustomer = useTranslations("customer");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const ready = summary !== null && !pending && nameMatches(typed, name);

  return (
    <form
      className="grid gap-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onConfirm();
      }}
    >
      {summary ? (
        <ul className="grid list-disc gap-1 ps-5">
          <li>{t("messages", { count: summary.messages })}</li>
          {summary.images > 0 && <li>{t("images", { count: summary.images })}</li>}
          {summary.voiceNotes > 0 && <li>{t("voiceNotes", { count: summary.voiceNotes })}</li>}
          <li>{t("rest")}</li>
          {summary.upcomingAppointment && (
            <li className="font-semibold text-destructive">
              {t("upcomingAppointment", {
                when: format.dateTime(summary.upcomingAppointment, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone }),
              })}
            </li>
          )}
          {summary.pendingAppointment && <li className="font-semibold text-destructive">{t("pendingAppointment")}</li>}
          {summary.awaitingReply && <li className="font-semibold text-destructive">{t("awaitingReply")}</li>}
        </ul>
      ) : (
        !error && <p className="text-muted-foreground">{t("loading")}</p>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={NAME_FIELD} className="block leading-5">
          {t.rich("typeName", { name: () => <bdi className="font-bold select-all">{name}</bdi> })}
        </Label>
        <Input
          id={NAME_FIELD}
          dir="auto"
          autoComplete="off"
          value={typed}
          disabled={pending}
          onChange={(event) => props.onType(event.target.value)}
          className="h-9 bg-white"
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error === "VALIDATION" ? t("nameChanged") : tErrors(error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="h-9" disabled={pending} onClick={props.onCancel}>
          {tCustomer("cancel")}
        </Button>
        <Button type="submit" className="h-9 bg-destructive px-4 text-white hover:bg-destructive/90" disabled={!ready}>
          {pending ? t("deleting") : t("confirm")}
        </Button>
      </div>
    </form>
  );
}
