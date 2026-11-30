"use client";

import { SendHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import type { MessageView } from "@/modules/messaging/conversations";
import { LanguageToggle } from "@/shared/ui/auth/language-toggle";
import { MessageList } from "@/shared/ui/chat/message-list";
import { useMessagePolling } from "@/shared/ui/chat/use-message-polling";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { Label } from "@/shared/ui/components/label";

const BODY_MAX = 2000;
const NAME_MAX = 60;
const TEXTAREA =
  "w-full resize-none rounded-lg border border-input bg-transparent px-2.5 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

type Initial = { messages: MessageView[]; lastSeq: number } | null;

function jsonPost(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

/** The visitor's side of Web Chat: the start form, then the conversation. */
export function VisitorChat({ slug, workspaceName, initial }: { slug: string; workspaceName: string; initial: Initial }) {
  const t = useTranslations("webChat");
  const [started, setStarted] = useState<Initial>(initial);
  const [unavailable, setUnavailable] = useState(false);

  return (
    <div className="mx-auto flex h-dvh w-full max-w-xl flex-col px-3 py-4 sm:px-4">
      <header className="flex items-center gap-3 pb-3">
        <span className="grid size-9 place-items-center rounded-xl bg-foreground text-sm font-semibold text-background" aria-hidden>
          {workspaceName.charAt(0)}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">
            <bdi>{workspaceName}</bdi>
          </h1>
          <p className="text-xs text-muted-foreground">{t("readBy", { name: workspaceName })}</p>
        </div>
        <LanguageToggle />
      </header>

      {unavailable ? (
        <UnavailableBanner />
      ) : started ? (
        <Conversation slug={slug} initial={started} />
      ) : (
        <StartForm
          slug={slug}
          // A brand-new chat starts with this message. If another tab had already started one (seq > 1), start
          // empty and let polling load the whole conversation instead of skipping its earlier messages.
          onStarted={(message) => setStarted({ messages: message.seq === 1 ? [message] : [], lastSeq: 0 })}
          onUnavailable={() => setUnavailable(true)}
        />
      )}
    </div>
  );
}

function UnavailableBanner() {
  const t = useTranslations("webChat");
  return (
    <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
      {t("unavailable")}
    </p>
  );
}

function StartForm({
  slug,
  onStarted,
  onUnavailable,
}: {
  slug: string;
  onStarted: (message: MessageView) => void;
  onUnavailable: () => void;
}) {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id per first message: pressing "Send" again after a lost response reuses it, so the server
  // recognises the retry instead of creating a second customer.
  const clientMessageId = useRef<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const body = String(form.get("body") ?? "").trim();
    if (!name || !body) return setError(t("errors.VALIDATION"));

    setPending(true);
    setError(null);
    clientMessageId.current ??= crypto.randomUUID();
    try {
      const res = await jsonPost(`/api/public/chat/${encodeURIComponent(slug)}/start`, {
        name,
        body,
        clientMessageId: clientMessageId.current,
      });
      if (res.ok) return onStarted(((await res.json()) as { message: MessageView }).message);
      if (res.status === 404) return onUnavailable();
      setError(t(res.status === 429 ? "errors.RATE_LIMITED" : res.status === 422 ? "errors.VALIDATION" : "errors.INTERNAL"));
    } catch {
      setError(t("errors.INTERNAL"));
    }
    setPending(false);
  }

  return (
    <form onSubmit={onSubmit} className="glass mt-2 grid gap-4 rounded-[18px] p-5 sm:p-6" noValidate>
      <div>
        <h2 className="text-lg font-semibold">{t("webChat.startTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("webChat.startSubtitle")}</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="name">{t("webChat.nameLabel")}</Label>
        <Input id="name" name="name" autoComplete="name" required maxLength={NAME_MAX} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="body">{t("webChat.messageLabel")}</Label>
        <textarea id="body" name="body" required rows={4} maxLength={BODY_MAX} className={TEXTAREA} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? t("chat.sending") : t("webChat.start")}
      </Button>
    </form>
  );
}

function Conversation({ slug, initial }: { slug: string; initial: NonNullable<Initial> }) {
  const t = useTranslations();
  const base = `/api/public/chat/${encodeURIComponent(slug)}/messages`;
  const { messages, send, retry, unavailable } = useMessagePolling({
    initial: initial.messages,
    fetchAfter: (after) => fetch(`${base}?after=${after}`, { cache: "no-store" }),
    send: (msg) => jsonPost(base, msg),
  });
  const [draft, setDraft] = useState("");

  function submit() {
    const body = draft.trim();
    if (!body || unavailable) return;
    send(body);
    setDraft("");
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        <MessageList messages={messages} own="INBOUND" ownLabel={t("chat.you")} onRetry={retry} />
      </div>
      {unavailable && <UnavailableBanner />}
      <form
        className="mt-2 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="draft" className="sr-only">
          {t("chat.placeholder")}
        </label>
        <textarea
          id="draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          rows={2}
          maxLength={BODY_MAX}
          disabled={unavailable}
          placeholder={t("chat.placeholder")}
          className={TEXTAREA}
        />
        <Button type="submit" size="icon" disabled={unavailable || !draft.trim()} aria-label={t("chat.send")}>
          <SendHorizontal className="size-4 rtl:-scale-x-100" />
        </Button>
      </form>
    </>
  );
}
