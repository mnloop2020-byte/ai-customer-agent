"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { addNoteAction, deleteNoteAction, editNoteAction } from "@/modules/crm/actions";
import type { ContactDetail } from "@/modules/crm/contacts";
import { Button } from "@/shared/ui/components/button";
import { Section } from "./section";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Note = ContactDetail["notes"][number];

const textarea =
  "min-h-20 w-full resize-y rounded-[10px] border border-input bg-white px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/** Team notes: anyone adds; only the author edits; the author or the owner deletes. */
export function NotesCard({
  contactId,
  notes,
  myMemberId,
  isOwner,
  now,
}: {
  contactId: string;
  notes: Note[];
  myMemberId: string | null;
  isOwner: boolean;
  now: Date;
}) {
  const t = useTranslations("customer");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [editingId, setEditingId] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function onAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = String(new FormData(event.currentTarget).get("body") ?? "");
    run(() => addNoteAction(contactId, body), () => formRef.current?.reset());
  }

  function onEdit(event: React.FormEvent<HTMLFormElement>, noteId: string) {
    event.preventDefault();
    const body = String(new FormData(event.currentTarget).get("body") ?? "");
    run(() => editNoteAction(noteId, body), () => setEditingId(null));
  }

  return (
    <Section title={t("notes.title")}>
      {notes.length === 0 && <p className="mb-2 text-sm text-muted-foreground">{t("notes.empty")}</p>}
      <ul className="divide-y divide-black/7">
        {notes.map((note) => {
          const mine = myMemberId !== null && note.authorMemberId === myMemberId;
          return (
            <li key={note.id} className="py-2.5 first:pt-0">
              {editingId === note.id ? (
                <form onSubmit={(e) => onEdit(e, note.id)} className="grid gap-2">
                  <textarea name="body" defaultValue={note.body} required maxLength={2000} className={textarea} aria-label={t("notes.title")} />
                  <div className="flex gap-2">
                    <Button type="submit" className="h-8 px-4" disabled={pending}>
                      {t("save")}
                    </Button>
                    <Button type="button" variant="ghost" className="h-8" onClick={() => setEditingId(null)}>
                      {t("cancel")}
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-[13px] leading-6 whitespace-pre-wrap">
                    <bdi>{note.body}</bdi>
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                    <span>
                      <bdi>{note.authorName ?? t("notes.formerMember")}</bdi> · {format.relativeTime(note.createdAt, now)}
                    </span>
                    {mine && (
                      <button type="button" className="font-medium text-primary hover:underline" onClick={() => setEditingId(note.id)}>
                        {t("edit")}
                      </button>
                    )}
                    {(mine || isOwner) && (
                      <button
                        type="button"
                        disabled={pending}
                        className="font-medium text-destructive hover:underline disabled:opacity-50"
                        onClick={() => {
                          if (window.confirm(t("notes.confirmDelete"))) run(() => deleteNoteAction(note.id));
                        }}
                      >
                        {t("notes.delete")}
                      </button>
                    )}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <form ref={formRef} onSubmit={onAdd} className="mt-2 grid gap-2">
        <textarea name="body" required maxLength={2000} placeholder={t("notes.placeholder")} aria-label={t("notes.placeholder")} className={textarea} />
        <Button type="submit" variant="outline" className="h-8 justify-self-start bg-white px-4" disabled={pending}>
          {t("notes.add")}
        </Button>
      </form>
    </Section>
  );
}
