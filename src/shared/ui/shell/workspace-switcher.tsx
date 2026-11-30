"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { switchWorkspaceAction } from "@/modules/workspaces/actions";
import type { MyWorkspace } from "@/modules/workspaces/switch";
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/shared/ui/components/dropdown-menu";

/** Shown only when the user belongs to two or more workspaces. */
export function WorkspaceSwitcher({ workspaces }: { workspaces: MyWorkspace[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (workspaces.length < 2) return null;

  const activeId = workspaces.find((w) => w.active)?.id ?? "";

  function change(workspaceId: string) {
    if (workspaceId === activeId) return;
    startTransition(async () => {
      const result = await switchWorkspaceAction(workspaceId);
      if (result.ok) router.refresh();
      else toast.error(t("account.switchFailed"));
    });
  }

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs text-muted-foreground">{t("account.workspaces")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={activeId} onValueChange={change}>
        {workspaces.map((w) => (
          <DropdownMenuRadioItem key={w.id} value={w.id} disabled={pending}>
            <span className="truncate">{w.name}</span>
            <span className="ms-auto text-xs text-muted-foreground">{t(`roles.${w.role}`)}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}
