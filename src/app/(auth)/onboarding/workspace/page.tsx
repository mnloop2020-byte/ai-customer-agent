import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/modules/identity/auth";
import { getWorkspaceContext } from "@/modules/workspaces/context";
import { COUNTRIES } from "@/modules/workspaces/regions";
import { listMyWorkspaces } from "@/modules/workspaces/switch";
import { AuthCard } from "@/shared/ui/auth/auth-card";
import { CreateWorkspaceForm } from "./create-workspace-form";

export default async function OnboardingWorkspacePage() {
  const requestHeaders = await headers();
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) redirect("/sign-in?next=%2Fonboarding%2Fworkspace");
  if (await getWorkspaceContext(requestHeaders)) redirect("/");
  // Onboarding is only for users with no workspace at all; members of another workspace are moved there.
  if ((await listMyWorkspaces(requestHeaders)).length > 0) redirect("/api/workspaces/recover");

  const t = await getTranslations("onboarding");
  const locale = await getLocale();
  const regionNames = new Intl.DisplayNames([locale], { type: "region" });
  const countries = COUNTRIES.map((code) => ({ code, name: regionNames.of(code) ?? code }));

  return (
    <AuthCard title={t("title")} subtitle={t("subtitle")}>
      <CreateWorkspaceForm countries={countries} />
    </AuthCard>
  );
}
