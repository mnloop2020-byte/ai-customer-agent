import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { resolveOpenTarget } from "@/modules/notifications/open";
import { SwitchAndOpen } from "./switch-and-open";

/** An alert's link: opens the conversation in the workspace it belongs to (switching first when needed). */
export default async function OpenAlertPage({ params }: { params: Promise<{ workspaceId: string; conversationId: string }> }) {
  const { workspaceId, conversationId } = await params;
  const target = await resolveOpenTarget(await headers(), workspaceId, conversationId);
  if (target === "not_found") notFound();
  const inboxPath = `/inbox/${encodeURIComponent(conversationId)}`;
  if (target === "redirect") redirect(inboxPath);
  return <SwitchAndOpen workspaceId={workspaceId} inboxPath={inboxPath} />;
}
