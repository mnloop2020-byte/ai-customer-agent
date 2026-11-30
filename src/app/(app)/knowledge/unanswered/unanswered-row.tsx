"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { answerUnansweredAction, dismissUnansweredAction } from "@/modules/agent/actions";
import { FAQ_TITLE_MAX, faqTitleFrom } from "@/modules/agent/input";
import type { UnansweredView } from "@/modules/agent/unanswered";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

const textarea =
  "min-h-20 w-full resize-y rounded-[10px] border border-input bg-white px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/** One open question: link to the conversation, "Add an answer" (question prefilled as the FAQ title), "Dismiss". */
export function UnansweredRow({ question, now }: { question: UnansweredView; now: Date }) {
  const t = useTranslations();
  const format = useFormatter();
  const id = useId();
  const dismiss = useCrmAction();
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") };
    setError(null);
    startTransition(async () => {
      const result = await answerUnansweredAction(question.id, input);
      if (result.ok) toast.success(t("unanswered.answered"));
      else if (result.code === "VALIDATION") setError(t("unanswered.invalid"));
      else if (result.code === "CONFLICT") setError(t("unanswered.conflict"));
      else toast.error(t(`errors.${result.code}`));
    });
  }

  function onDismiss() {
    if (!window.confirm(t("unanswered.confirmDismiss"))) return;
    dismiss.run(() => dismissUnansweredAction(question.id), () => toast.success(t("unanswered.dismissed")));
  }

  return (
    <li className="rounded-[14px] border border-black/7 bg-white px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            <bdi>{question.question}</bdi>
          </p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {t("unanswered.asked", { when: format.relativeTime(question.createdAt, now) })} ·{" "}
            <Link href={`/customers/${question.contactId}#conversation`} className="font-medium text-primary hover:underline">
              {t("unanswered.openConversation")}
            </Link>
          </p>
        </div>
        {!answering && (
          <>
            <Button className="h-8" onClick={() => setAnswering(true)}>
              {t("unanswered.answer")}
            </Button>
            <Button variant="outline" className="h-8 bg-white" disabled={dismiss.pending} onClick={onDismiss}>
              {t("unanswered.dismiss")}
            </Button>
          </>
        )}
      </div>

      {answering && (
        <form onSubmit={submit} className="mt-3 grid gap-3 border-t border-black/7 pt-3">
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-title`} className="text-xs text-muted-foreground">
              {t("unanswered.questionLabel")}
            </label>
            <Input
              id={`${id}-title`}
              name="title"
              required
              maxLength={FAQ_TITLE_MAX}
              defaultValue={faqTitleFrom(question.question)}
              className="h-9 bg-white text-sm"
            />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-body`} className="text-xs text-muted-foreground">
              {t("unanswered.answerLabel")}
            </label>
            <textarea id={`${id}-body`} name="body" required maxLength={1000} autoFocus className={textarea} />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" className="h-9 px-4" disabled={pending}>
              {t("unanswered.save")}
            </Button>
            <Button type="button" variant="ghost" className="h-9" onClick={() => setAnswering(false)}>
              {t("unanswered.cancel")}
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
