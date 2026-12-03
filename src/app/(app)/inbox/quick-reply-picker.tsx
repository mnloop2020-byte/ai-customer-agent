"use client";

import { Zap } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type KeyboardEvent } from "react";
import type { QuickReplyView } from "@/modules/inbox/quick-replies";
import { pickerMatches, pickerQuery } from "@/modules/inbox/picker";
import type { ComposerAddon, ComposerControls } from "@/shared/ui/chat/conversation-pane";
import { cn } from "@/shared/ui/cn";

type Reply = Pick<QuickReplyView, "id" | "title" | "body">;

const LIST_ID = "quick-reply-list";

function focusDraftEnd() {
  requestAnimationFrame(() => {
    const box = document.getElementById("staff-draft");
    if (box instanceof HTMLTextAreaElement) {
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });
}

/**
 * The saved-replies picker for the reply box (spec §5.3), as a ConversationPane add-on.
 * - Opens while the box starts with "/" or "ظ" and some title matches what follows, or from the ⚡ button.
 * - "/" and ⚡ highlight the first match, so Enter inserts it. "ظ" (the same key on the Arabic layout, and
 *   the first letter of real words such as "ظهراً") highlights nothing until an arrow key is pressed, so
 *   Enter keeps sending the message as typed (Review Focus 4).
 * - Choosing a reply puts its text in the box; it is never sent by itself.
 */
export function useQuickReplyPicker(replies: Reply[]): ComposerAddon {
  const t = useTranslations("inbox");
  const [manualDraft, setManualDraft] = useState<string | null>(null); // ⚡ pressed while the box held this text
  const [dismissedDraft, setDismissedDraft] = useState<string | null>(null); // Esc: closed until the draft changes
  const [highlight, setHighlight] = useState<{ draft: string; index: number } | null>(null);

  function state(controls: ComposerControls) {
    const manual = manualDraft === controls.draft;
    const query = pickerQuery(controls.draft);
    const ids = pickerMatches(query ?? "", replies);
    const shown = ids.map((id) => replies.find((r) => r.id === id)).filter((r): r is Reply => r !== undefined);
    const open =
      !controls.disabled &&
      dismissedDraft !== controls.draft &&
      (manual || (query !== null && shown.length > 0));
    // The highlight belongs to the draft it was chosen for; typing resets it to the default.
    const defaultIndex = manual || controls.draft.startsWith("/") ? 0 : -1;
    const index = highlight && highlight.draft === controls.draft ? highlight.index : defaultIndex;
    return { shown, open, index: Math.min(index, shown.length - 1) };
  }

  function close(controls: ComposerControls) {
    setManualDraft(null);
    setHighlight(null);
    setDismissedDraft(controls.draft);
  }

  function choose(reply: Reply, controls: ComposerControls) {
    const query = pickerQuery(controls.draft);
    const current = controls.draft.trim();
    // Typed trigger ("/موعد") → replaced by the reply; ⚡ with other text → the reply goes on a new line.
    const next = query !== null || !current ? reply.body : `${controls.draft.trimEnd()}\n${reply.body}`;
    controls.setDraft(next);
    setManualDraft(null);
    setHighlight(null);
    setDismissedDraft(next);
    focusDraftEnd();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, controls: ComposerControls): boolean {
    const { open, shown, index } = state(controls);
    if (!open) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      close(controls);
      return true;
    }
    if (shown.length === 0) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const from = index < 0 ? (step === 1 ? -1 : 0) : index;
      setHighlight({ draft: controls.draft, index: (from + step + shown.length) % shown.length });
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && index >= 0) {
      event.preventDefault();
      choose(shown[index], controls);
      return true;
    }
    return false;
  }

  function render(controls: ComposerControls) {
    const { open, shown, index } = state(controls);
    return (
      <>
        <button
          type="button"
          disabled={controls.disabled}
          aria-label={t("quickReplies")}
          aria-expanded={open}
          aria-controls={open ? LIST_ID : undefined}
          title={t("quickRepliesHint")}
          onClick={() => {
            if (open) return close(controls);
            setDismissedDraft(null);
            setHighlight(null);
            if (!controls.draft.trim()) {
              controls.setDraft("/"); // the typed trigger: what follows filters the list
              setManualDraft(null);
            } else {
              setManualDraft(controls.draft);
            }
            focusDraftEnd();
          }}
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-black/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50",
            open && "bg-accent text-primary",
          )}
        >
          <Zap aria-hidden className="size-4.5" strokeWidth={1.8} />
        </button>
        {open && (
          <div className="absolute inset-x-0 bottom-full z-10 mb-2 overflow-hidden rounded-xl border border-black/7 bg-white shadow-lg">
            <p className="border-b border-black/5 px-3 py-2 text-xs font-semibold text-muted-foreground">{t("quickReplies")}</p>
            {shown.length === 0 ? (
              <p className="px-3 py-3 text-sm text-muted-foreground">{t("quickRepliesEmpty")}</p>
            ) : (
              <ul id={LIST_ID} role="listbox" aria-label={t("quickReplies")} className="max-h-64 overflow-y-auto py-1">
                {shown.map((reply, i) => (
                  <li
                    key={reply.id}
                    role="option"
                    aria-selected={i === index}
                    // mousedown, not click: the reply box keeps focus
                    onMouseDown={(event) => {
                      event.preventDefault();
                      choose(reply, controls);
                    }}
                    onMouseEnter={() => setHighlight({ draft: controls.draft, index: i })}
                    className={cn("grid cursor-pointer gap-0.5 px-3 py-2", i === index && "bg-accent")}
                  >
                    <span className="truncate text-sm font-semibold">
                      <bdi>{reply.title}</bdi>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      <bdi>{reply.body}</bdi>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-black/5 px-3 py-2 text-end">
              <Link href="/settings/quick-replies" prefetch={false} className="text-xs font-medium text-primary hover:underline">
                {t("quickRepliesManage")}
              </Link>
            </div>
          </div>
        )}
      </>
    );
  }

  return { render, onKeyDown };
}
