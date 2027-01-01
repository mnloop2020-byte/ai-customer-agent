"use client";

import { Globe, MessageSquare, Phone } from "lucide-react";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { recordConsentAction, setAssigneeAction, updateContactAction } from "@/modules/crm/actions";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/components/tooltip";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { cn } from "@/shared/ui/cn";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";
import { DeleteCustomer } from "./delete-customer";

type Props = {
  contact: { id: string; displayName: string; primaryPhone: string | null; email: string | null; createdAt: Date; webVisitor: boolean };
  /** The customer has a conversation: the "Conversation" button jumps to its panel. */
  hasConversation: boolean;
  assigneeMemberId: string | null;
  members: Array<{ memberId: string; name: string }>;
  consent: "GRANTED" | "REVOKED" | "NONE";
  isOwner: boolean;
  timeZone: string;
  now: Date;
};

const CONSENT_TONE = {
  GRANTED: "bg-success-soft text-success",
  REVOKED: "bg-lost-soft text-lost",
  NONE: "bg-black/5 text-ink-2",
} as const;

export function CustomerHeader({ contact, hasConversation, assigneeMemberId, members, consent, isOwner, timeZone, now }: Props) {
  const t = useTranslations("customer");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [editing, setEditing] = useState(false);
  const phone = contact.primaryPhone ? (parsePhoneNumberFromString(contact.primaryPhone)?.formatInternational() ?? contact.primaryPhone) : null;

  function onSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(
      () =>
        updateContactAction(contact.id, {
          displayName: String(form.get("displayName") ?? ""),
          phone: String(form.get("phone") ?? "") || null,
          email: String(form.get("email") ?? "") || null,
        }),
      () => setEditing(false),
    );
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3.5">
        <CustomerAvatar id={contact.id} name={contact.displayName} className="size-13 text-xl" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">
            <bdi>{contact.displayName}</bdi>
          </h1>
          {contact.webVisitor && <WebVisitorBadge className="mt-1" />}
          <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[12.5px] text-muted-foreground">
            {phone && (
              <span>
                {t("phone")}{" "}
                <b className="font-semibold text-ink-2" dir="ltr">
                  {phone}
                </b>
              </span>
            )}
            {contact.email && (
              <span>
                {t("email")}{" "}
                <b className="font-semibold text-ink-2" dir="ltr">
                  {contact.email}
                </b>
              </span>
            )}
            <span>{t("added", { when: format.relativeTime(contact.createdAt, now) })}</span>
            <label className="inline-flex items-center gap-1.5">
              {t("assignee")}
              <select
                aria-label={t("assignee")}
                value={assigneeMemberId ?? ""}
                disabled={pending}
                onChange={(e) => run(() => setAssigneeAction(contact.id, e.target.value || null))}
                className="rounded-md border border-black/10 bg-white px-1.5 py-0.5 text-[12.5px] font-semibold text-ink-2"
              >
                <option value="">{t("unassigned")}</option>
                {members.map((m) => (
                  <option key={m.memberId} value={m.memberId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", CONSENT_TONE[consent])}>
                <span className="size-1.5 rounded-full bg-current" aria-hidden />
                {t(`consent.${consent}`)}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (consent === "GRANTED") return run(() => recordConsentAction(contact.id, "REVOKED"));
                  // Granting is proof for PDPL, so it needs a deliberate yes; withdrawing stays one click.
                  if (window.confirm(t("consent.confirmGrant"))) run(() => recordConsentAction(contact.id, "GRANTED"));
                }}
                className="text-[12px] font-medium text-brand hover:underline disabled:opacity-50"
              >
                {consent === "GRANTED" ? t("consent.revoke") : t("consent.grant")}
              </button>
            </span>
          </div>
        </div>
        <div className="flex gap-2">
          {hasConversation ? (
            <Button
              variant="outline"
              className="h-8 bg-white"
              onClick={() => {
                document.getElementById("conversation")?.scrollIntoView({ behavior: "smooth", block: "start" });
                document.getElementById("staff-draft")?.focus({ preventScroll: true });
              }}
            >
              <MessageSquare aria-hidden />
              {t("conversation")}
            </Button>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                {/* A disabled button gets no pointer events; the wrapper keeps the tooltip reachable. */}
                <span tabIndex={0} className="rounded-lg focus-visible:outline-2 focus-visible:outline-ring">
                  <Button variant="outline" className="h-8 bg-white" disabled>
                    <MessageSquare aria-hidden />
                    {t("conversation")}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("noConversationYet")}</TooltipContent>
            </Tooltip>
          )}
          {contact.primaryPhone && (
            <Button asChild variant="outline" className="h-8 bg-white">
              <a href={`tel:${contact.primaryPhone}`}>
                <Phone aria-hidden />
                {t("call")}
              </a>
            </Button>
          )}
          <Button variant="ghost" className="h-8 text-muted-foreground" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
            {t("edit")}
          </Button>
        </div>
      </div>

      {editing && (
        <CustomerEditPanel contact={contact} isOwner={isOwner} timeZone={timeZone} pending={pending} onSave={onSave} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

/** The fields staff can change and, apart from them, the owner's "Delete customer". */
export function CustomerEditPanel(props: {
  contact: Pick<Props["contact"], "id" | "displayName" | "primaryPhone" | "email">;
  isOwner: boolean;
  timeZone: string;
  pending: boolean;
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}) {
  const { contact, pending } = props;
  const t = useTranslations("customer");
  const tCommon = useTranslations("common");
  return (
    <div className="grid gap-4 rounded-[14px] border border-black/7 bg-white p-4">
      <form onSubmit={props.onSave} className="grid gap-3 sm:grid-cols-3" aria-label={t("editTitle")}>
        <div className="grid gap-1.5">
          <Label htmlFor="edit-name">{tCommon("name")}</Label>
          <Input id="edit-name" name="displayName" defaultValue={contact.displayName} required maxLength={120} className="h-9 bg-white" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="edit-phone">{t("phone")}</Label>
          <Input id="edit-phone" name="phone" type="tel" dir="ltr" defaultValue={contact.primaryPhone ?? ""} className="h-9 bg-white" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="edit-email">{t("email")}</Label>
          <Input id="edit-email" name="email" type="email" dir="ltr" defaultValue={contact.email ?? ""} className="h-9 bg-white" />
        </div>
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" className="h-9 px-4" disabled={pending}>
            {t("save")}
          </Button>
          <Button type="button" variant="ghost" className="h-9" onClick={props.onClose}>
            {t("cancel")}
          </Button>
        </div>
      </form>
      {/* Outside the form: React events of the dialog's own form would reach this one too. */}
      {props.isOwner && (
        <div className="border-t border-black/7 pt-3">
          <DeleteCustomer contactId={contact.id} name={contact.displayName} timeZone={props.timeZone} />
        </div>
      )}
    </div>
  );
}

/** "Website visitor · unverified": the customer came through Web Chat and has no phone or email yet. */
export function WebVisitorBadge({ className }: { className?: string }) {
  const t = useTranslations("customer");
  return (
    <span
      title={t("webVisitorHint")}
      className={cn("inline-flex shrink-0 items-center gap-1 rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-ink-2", className)}
    >
      <Globe className="size-3" aria-hidden />
      {t("webVisitor")}
    </span>
  );
}
