import { resolvePublicChat, startVisitorChat, visitorCookieName, visitorSetCookie } from "@/modules/messaging/visitor";
import { AppError } from "@/shared/errors/app-error";
import { readJsonBody } from "@/shared/http/read-json";
import { errorResponse, jsonNoStore, readCookie } from "@/shared/http/responses";
import { getClientIp } from "@/shared/security/client-ip";
import { isSameOrigin } from "@/shared/security/same-origin";

type Body = { name?: unknown; clientMessageId?: unknown; body?: unknown };

/** A visitor's first message: creates the customer (or reuses a valid cookie) and sets the visitor cookie. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    const scope = await resolvePublicChat((await params).slug);
    if (!scope) throw new AppError("NOT_FOUND"); // unknown slug and disabled chat look the same
    if (!isSameOrigin(request.headers)) throw new AppError("FORBIDDEN");

    const input = ((await readJsonBody(request)) ?? {}) as Body;
    const { token, message } = await startVisitorChat(scope, {
      token: readCookie(request, visitorCookieName(scope.workspaceId)),
      name: input.name as string,
      clientMessageId: input.clientMessageId as string,
      body: input.body as string,
      ip: getClientIp(request.headers),
    });

    const response = jsonNoStore({ message });
    response.headers.append("Set-Cookie", visitorSetCookie(scope.workspaceId, token));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
