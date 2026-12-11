import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAgentSettings } from "@/modules/agent/settings";
import { countOpenUnanswered } from "@/modules/agent/unanswered";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { countAttention, countPendingAlerts } from "@/modules/inbox/list";
import { auth } from "@/modules/identity/auth";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { listMyWorkspaces } from "@/modules/workspaces/switch";
import { AppError } from "@/shared/errors/app-error";
import { AppShell } from "@/shared/ui/shell/app-shell";
import { RegisterServiceWorker } from "@/shared/ui/shell/register-sw";

/** Everything inside the signed-in app: needs a session and an active workspace membership. */
export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const requestHeaders = await headers();

  let destination: string | null = null;
  let ctx: Awaited<ReturnType<typeof requireWorkspaceContext>> | null = null;
  try {
    ctx = await requireWorkspaceContext(requestHeaders);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // No usable workspace: the recover route moves the user to another membership or to onboarding.
    destination = error.code === "UNAUTHENTICATED" ? "/sign-in" : "/api/workspaces/recover";
  }
  if (destination || !ctx) redirect(destination ?? "/sign-in"); // must stay outside try/catch (redirect throws)

  const [session, workspaces, profile, openQuestions, attention, alerts, agent] = await Promise.all([
    auth.api.getSession({ headers: requestHeaders }),
    listMyWorkspaces(requestHeaders),
    getWorkspaceProfile(ctx),
    countOpenUnanswered(requestHeaders),
    countAttention(requestHeaders),
    countPendingAlerts(requestHeaders),
    getAgentSettings(requestHeaders),
  ]);

  return (
    // Keyed by workspace: a switch remounts the shell, so its polled counts (and the alert sound) start fresh.
    <AppShell
      key={ctx.workspaceId}
      showAppointments={templateAllowsAppointments(profile.template)}
      openQuestions={openQuestions}
      attention={attention}
      alerts={alerts}
      agentOn={agent.enabled && agent.configured}
      workspaceName={workspaces.find((w) => w.active)?.name ?? ""}
      userName={session?.user.name ?? ""}
      userEmail={session?.user.email ?? ""}
      workspaces={workspaces}
    >
      {children}
      <RegisterServiceWorker />
    </AppShell>
  );
}
