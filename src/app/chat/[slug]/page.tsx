import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import type { MessageView } from "@/modules/messaging/conversations";
import { hasVisitorChat, resolvePublicChat, visitorCookieName, visitorLatestMessages } from "@/modules/messaging/visitor";
import { AppError } from "@/shared/errors/app-error";
import { VisitorChat } from "./visitor-chat";

// Personal and per-visitor: rendered on every request, never cached (the proxy adds Cache-Control too).
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const scope = await resolvePublicChat((await params).slug);
  return { title: scope?.workspaceName, robots: { index: false, follow: false } };
}

/** The public Web Chat page of a workspace: the start form for a new visitor, else their conversation. */
export default async function PublicChatPage({ params }: Props) {
  const { slug } = await params;
  const scope = await resolvePublicChat(slug);
  if (!scope) notFound(); // unknown slug and disabled chat look the same

  const token = (await cookies()).get(visitorCookieName(scope.workspaceId))?.value ?? null;
  let initial: { messages: MessageView[]; lastSeq: number } | null = null;
  if (token && (await hasVisitorChat(scope, token))) {
    try {
      initial = await visitorLatestMessages(scope, token);
    } catch (error) {
      // Reloading very fast can hit the read limit: show the chat and let polling catch up.
      if (!(error instanceof AppError && error.code === "RATE_LIMITED")) throw error;
      initial = { messages: [], lastSeq: 0 };
    }
  }

  return <VisitorChat slug={slug} workspaceName={scope.workspaceName} initial={initial} />;
}
