"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { switchWorkspaceAction } from "@/modules/workspaces/actions";

/** Switches the active workspace (a user action, never a render side effect) and then opens the conversation. */
export function SwitchAndOpen({ workspaceId, inboxPath }: { workspaceId: string; inboxPath: string }) {
  const t = useTranslations("notifications.open");
  const router = useRouter();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (started.current) return; // React may run effects twice in development
    started.current = true;
    void switchWorkspaceAction(workspaceId).then((result) => {
      if (!result.ok) return setFailed(true);
      router.replace(inboxPath);
      router.refresh();
    });
  }, [workspaceId, inboxPath, router]);

  return (
    <p role="status" className="px-6 py-16 text-center text-sm text-muted-foreground">
      {failed ? t("failed") : t("switching")}
    </p>
  );
}
