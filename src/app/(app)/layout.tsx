import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { countOpenUnanswered } from "@/modules/agent/unanswered";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { countAttention, countPendingAlerts } from "@/modules/inbox/list";
import { auth } from "@/modules/identity/auth";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { listMyWorkspaces } from "@/modules/workspaces/switch";
import { AppError } from "@/shared/errors/app-error";
import { Rail } from "@/shared/ui/shell/rail";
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

  const [session, workspaces, profile, openQuestions, attention, alerts] = await Promise.all([
    auth.api.getSession({ headers: requestHeaders }),
    listMyWorkspaces(requestHeaders),
    getWorkspaceProfile(ctx),
    countOpenUnanswered(requestHeaders),
    countAttention(requestHeaders),
    countPendingAlerts(requestHeaders),
  ]);

  return (
    <div className="flex min-h-dvh p-3 sm:p-6">
      <div className="glass mx-auto flex w-full max-w-[1400px] overflow-hidden rounded-[18px]">
        {/* Keyed by workspace: a switch remounts the rail, so its polled counts (and the alert sound) start fresh. */}
        <Rail
          key={ctx.workspaceId}
          showAppointments={templateAllowsAppointments(profile.template)}
          openQuestions={openQuestions}
          attention={attention}
          alerts={alerts}
          userName={session?.user.name ?? ""} userEmail={session?.user.email ?? ""} workspaces={workspaces} />
        <main className="min-w-0 flex-1">{children}</main>
        <RegisterServiceWorker />
      </div>
    </div>
  );
}
