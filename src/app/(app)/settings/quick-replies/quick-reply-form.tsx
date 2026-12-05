"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { createQuickReplyAction, deleteQuickReplyAction, updateQuickReplyAction } from "@/modules/inbox/actions";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Reply = { id: string; title: string; body: string };

const textarea =
  "min-h-28 w-full resize-y rounded-[10px] border border-input bg-white px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/** Add or edit one saved reply. The module validates; VALIDATION and the 100-reply limit are explained in the form. */
function QuickReplyForm({ reply, max, onDone }: { reply?: Reply; max: number; onDone: () => void }) {
  const t = useTranslations();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") };
    setError(null);
    startTransition(async () => {
      const result = reply ? await updateQuickReplyAction(reply.id, input) : await createQuickReplyAction(input);
      if (result.ok) {
        toast.success(t("quickReplies.saved"));
        onDone();
      } else if (result.code === "VALIDATION") setError(t("quickReplies.invalid"));
      else if (result.code === "CONFLICT") setError(t("quickReplies.limit", { max }));
      else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-black/7 bg-white p-4">
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          {t("quickReplies.titleLabel")}
        </label>
        <Input id={`${id}-title`} name="title" required maxLength={60} defaultValue={reply?.title} autoFocus className="h-9 bg-white" />
        <p className="text-xs text-muted-foreground">{t("quickReplies.titleHint")}</p>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-body`} className="text-sm font-medium">
          {t("quickReplies.bodyLabel")}
        </label>
        <textarea id={`${id}-body`} name="body" required maxLength={2000} defaultValue={reply?.body ?? ""} className={textarea} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="h-9 px-5" disabled={pending}>
          {t("quickReplies.save")}
        </Button>
        <Button type="button" variant="ghost" className="h-9" onClick={onDone}>
          {t("quickReplies.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The workspace's saved replies: list, add, edit inline, delete. The actions revalidate, so the list refreshes itself. */
export function QuickRepliesList({ replies, max }: { replies: Reply[]; max: number }) {
  const t = useTranslations("quickReplies");
  const { pending, run } = useCrmAction();
  // null = no form; "new" = adding; an id = editing that reply.
  const [open, setOpen] = useState<string | null>(null);

  function remove(reply: Reply) {
    if (!window.confirm(t("confirmDelete"))) return;
    run(() => deleteQuickReplyAction(reply.id), () => toast.success(t("deleted")));
  }

  return (
    <section aria-labelledby="quick-replies-heading" className="grid gap-3 rounded-xl border border-black/7 bg-white/70 p-5">
      <div className="flex items-center gap-3">
        <h2 id="quick-replies-heading" className="flex-1 text-base font-semibold">
          {t("listTitle")}{" "}
          <span className="text-sm font-normal text-muted-foreground">{t("count", { count: replies.length, max })}</span>
        </h2>
        {open !== "new" && replies.length < max && (
          <Button type="button" variant="outline" className="h-8 bg-white px-3" onClick={() => setOpen("new")}>
            <Plus aria-hidden />
            {t("add")}
          </Button>
        )}
      </div>

      {open === "new" && <QuickReplyForm max={max} onDone={() => setOpen(null)} />}

      {replies.length === 0 && open !== "new" ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid divide-y divide-black/5">
          {replies.map((reply) =>
            open === reply.id ? (
              <li key={reply.id} className="py-3">
                <QuickReplyForm reply={reply} max={max} onDone={() => setOpen(null)} />
              </li>
            ) : (
              <li key={reply.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">
                    <bdi>{reply.title}</bdi>
                  </p>
                  <p className="mt-0.5 line-clamp-3 text-[13px] whitespace-pre-line text-muted-foreground">
                    <bdi>{reply.body}</bdi>
                  </p>
                </div>
                <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t("edit")} title={t("edit")} onClick={() => setOpen(reply.id)}>
                  <Pencil aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={t("delete")}
                  title={t("delete")}
                  disabled={pending}
                  onClick={() => remove(reply)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
