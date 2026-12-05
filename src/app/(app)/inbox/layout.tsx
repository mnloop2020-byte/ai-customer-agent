import { headers } from "next/headers";
import { listInbox } from "@/modules/inbox/list";
import { InboxShell } from "./inbox-shell";

/** /inbox and /inbox/<id>: the shared list stays on screen while conversations open beside it. */
export default async function InboxLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const initial = await listInbox(await headers(), {});
  return <InboxShell initial={initial}>{children}</InboxShell>;
}
