import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/modules/identity/auth";

const handlers = toNextJsHandler(auth);

/**
 * Better Auth's workspace (organization) endpoints are not exposed over HTTP: workspaces, members and
 * invitations go through src/modules/workspaces, which validates input, enforces owner/staff (never "admin")
 * and writes the audit log. The modules call auth.api.* on the server, which does not pass through here.
 * Prefix-based on purpose, so endpoints added by future Better Auth versions are blocked too.
 */
function isWorkspaceEndpoint(request: Request): boolean {
  let path = new URL(request.url).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    return true; // malformed encoding: refuse
  }
  const normalized = path.replace(/\/{2,}/g, "/").replace(/\/+$/, "").toLowerCase();
  return normalized === "/api/auth/organization" || normalized.startsWith("/api/auth/organization/");
}

const notFound = () => new Response("Not Found", { status: 404 });

export async function GET(request: Request): Promise<Response> {
  return isWorkspaceEndpoint(request) ? notFound() : handlers.GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return isWorkspaceEndpoint(request) ? notFound() : handlers.POST(request);
}
