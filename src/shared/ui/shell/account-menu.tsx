"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Direction } from "radix-ui";
import { authClient } from "@/modules/identity/auth-client";
import type { MyWorkspace } from "@/modules/workspaces/switch";
import { unsubscribeThisDeviceOnSignOut } from "@/shared/ui/push/client";
import { Avatar, AvatarFallback } from "@/shared/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/components/dropdown-menu";
import { LanguageSwitcher } from "@/shared/ui/shell/language-switcher";
import { WorkspaceSwitcher } from "@/shared/ui/shell/workspace-switcher";

export type AccountMenuProps = {
  userName: string;
  userEmail: string;
  workspaces: MyWorkspace[];
};

export function AccountMenu({ userName, userEmail, workspaces }: AccountMenuProps) {
  const t = useTranslations("account");
  const router = useRouter();
  const towardContent = Direction.useDirection() === "rtl" ? "left" : "right";

  async function signOut() {
    // This device stops receiving Push from every workspace before the session ends (never blocks sign-out).
    await unsubscribeThisDeviceOnSignOut();
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("menu")}
        className="mt-2 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Avatar className="size-7">
          <AvatarFallback className="bg-accent text-xs font-semibold text-primary">
            {userName.trim().charAt(0).toUpperCase() || "؟"}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={towardContent} align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="font-semibold text-foreground">{userName}</div>
          <div className="truncate text-xs text-muted-foreground" dir="ltr">
            {userEmail}
          </div>
        </DropdownMenuLabel>
        <WorkspaceSwitcher workspaces={workspaces} />
        <DropdownMenuSeparator />
        <LanguageSwitcher />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOut className="size-4" aria-hidden />
          {t("signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
