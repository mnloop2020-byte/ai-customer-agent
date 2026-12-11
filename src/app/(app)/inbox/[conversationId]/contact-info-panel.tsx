"use client";

import { ExternalLink, X } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type { LeadStatus } from "@/generated/prisma/enums";
import { cn } from "@/shared/ui/cn";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { LeadStatusChip } from "@/shared/ui/crm/lead-status-chip";
import { WebVisitorBadge } from "../../customers/[contactId]/customer-header";

/** What the panel shows (read-only; editing stays on the customer page). */
export type InfoContact = {
  id: string;
  displayName: string;
  phone: string | null; // formatted for display
  email: string | null;
  webVisitor: boolean;
  lead: { title: string; status: LeadStatus } | null;
  nextStep: { text: string; dueAt: Date } | null;
  notes: Array<{
    id: string;
    body: string;
    authorName: string | null;
    createdAt: Date;
  }>; // latest 3
};

/**
 * "Customer info", like WhatsApp's contact info: slides in from the inline end over the conversation
 * (full screen on a phone). Esc or ✕ closes it and focus returns to the name that opened it.
 * `docked`: on very wide screens the same content stays beside the conversation instead (no dialog, no ✕).
 */
export function ContactInfoPanel({
  contact,
  open = false,
  onClose,
  docked = false,
}: {
  contact: InfoContact;
  open?: boolean;
  onClose?: () => void;
  docked?: boolean;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || docked || !onClose) return;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, docked]);

  const date = (d: Date) =>
    format.dateTime(d, {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    });

  return (
    <aside
      role={docked ? "complementary" : "dialog"}
      aria-labelledby={
        docked ? "contact-info-docked-title" : "contact-info-title"
      }
      aria-hidden={docked ? undefined : !open}
      inert={docked ? undefined : !open}
      className={cn(
        docked
          ? "hidden w-[320px] shrink-0 flex-col border-s border-black/6 bg-white 2xl:flex"
          : "absolute inset-0 2xl:hidden z-20 flex flex-col bg-white transition-[translate,opacity] duration-200 ease-out md:start-auto md:w-[340px] md:border-s md:border-black/7 md:shadow-xl",
        !docked &&
          (open
            ? "translate-x-0 opacity-100"
            : "pointer-events-none opacity-0 ltr:translate-x-6 rtl:-translate-x-6"),
      )}
    >
      <header className="flex items-center gap-2 border-b border-black/7 px-4 py-3">
        <h2
          id={docked ? "contact-info-docked-title" : "contact-info-title"}
          className="flex-1 font-semibold"
        >
          {t("inbox.info")}
        </h2>
        {!docked && (
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg text-ink-2 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X aria-hidden className="size-4.5" />
            <span className="sr-only">{t("inbox.closeInfo")}</span>
          </button>
        )}
      </header>

      <div className="grid flex-1 content-start gap-5 overflow-y-auto px-4 py-5">
        <div className="grid justify-items-center gap-2 text-center">
          <CustomerAvatar
            id={contact.id}
            name={contact.displayName}
            className="size-18 text-2xl"
          />
          <p className="text-lg font-semibold">
            <bdi>{contact.displayName}</bdi>
          </p>
          {contact.webVisitor && <WebVisitorBadge />}
          {(contact.phone || contact.email) && (
            <dl className="grid gap-0.5 text-sm text-muted-foreground">
              {contact.phone && (
                <div>
                  <dt className="sr-only">{t("customer.phone")}</dt>
                  <dd dir="ltr">{contact.phone}</dd>
                </div>
              )}
              {contact.email && (
                <div>
                  <dt className="sr-only">{t("customer.email")}</dt>
                  <dd dir="ltr">{contact.email}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        <section className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {t("customer.lead.title")}
          </h3>
          {contact.lead ? (
            <div className="flex flex-wrap items-center gap-2">
              <bdi className="text-sm font-medium">{contact.lead.title}</bdi>
              <LeadStatusChip status={contact.lead.status} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("customer.lead.none")}
            </p>
          )}
        </section>

        <section className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {t("customer.nextStep.label")}
          </h3>
          {contact.nextStep ? (
            <p className="text-sm">
              <bdi>{contact.nextStep.text}</bdi>{" "}
              <span className="text-muted-foreground">
                · {date(contact.nextStep.dueAt)}
              </span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("customer.nextStep.none")}
            </p>
          )}
        </section>

        <section className="grid gap-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {t("inbox.lastNotes")}
          </h3>
          {contact.notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("customer.notes.empty")}
            </p>
          ) : (
            <ul className="grid gap-2">
              {contact.notes.map((note) => (
                <li
                  key={note.id}
                  className="rounded-lg bg-summary/60 px-3 py-2 text-sm"
                >
                  <p className="leading-6 whitespace-pre-wrap break-words">
                    <bdi>{note.body}</bdi>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    <bdi>
                      {note.authorName ?? t("customer.notes.formerMember")}
                    </bdi>{" "}
                    · {date(note.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <footer className="border-t border-black/7 px-4 py-3">
        <Link
          href={`/customers/${encodeURIComponent(contact.id)}`}
          className="flex h-9 items-center justify-center gap-2 rounded-lg border border-black/10 text-sm font-medium hover:bg-black/4"
        >
          {t("inbox.openCustomer")}
          <ExternalLink aria-hidden className="size-3.5" />
        </Link>
      </footer>
    </aside>
  );
}
