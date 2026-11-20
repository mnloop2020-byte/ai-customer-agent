import { recoverActiveWorkspace } from "@/modules/workspaces/switch";

/**
 * Reached when a signed-in user has no usable active workspace (e.g. they were removed from it).
 * Lives in a route handler because switching may update the session cookie, which pages cannot do.
 * Sends them to another workspace they belong to, or to onboarding when they have none.
 */
export async function GET(request: Request): Promise<Response> {
  const recovered = await recoverActiveWorkspace(request.headers);
  const target = recovered ? "/" : "/onboarding/workspace";
  return Response.redirect(new URL(target, request.url), 303);
}
