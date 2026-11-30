import {
  postVisitorMessage,
  resolvePublicChat,
  visitorCookieName,
  visitorMessages,
  visitorSetCookie,
} from "@/modules/messaging/visitor";
import { AppError } from "@/shared/errors/app-error";
import { readJsonBody } from "@/shared/http/read-json";
import { afterParam, errorResponse, jsonNoStore, readCookie } from "@/shared/http/responses";
import { isSameOrigin } from "@/shared/security/same-origin";

type Params = { params: Promise<{ slug: string }> };
type Body = { clientMessageId?: unknown; body?: unknown };

async function visitorScope(params: Params["params"]) {
  const scope = await resolvePublicChat((await params).slug);
  if (!scope) throw new AppError("NOT_FOUND"); // unknown slug and disabled chat look the same
  return scope;
}

/** The visitor's messages after ?after=N (polling). Refreshes the visitor cookie. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  try {
    const scope = await visitorScope(params);
    const after = afterParam(request);
    const token = readCookie(request, visitorCookieName(scope.workspaceId)) ?? "";
    const response = jsonNoStore(await visitorMessages(scope, token, after));
    // Re-send the (valid) cookie so an active visitor's 90 days start again; the page itself cannot set cookies.
    response.headers.append("Set-Cookie", visitorSetCookie(scope.workspaceId, token));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

/** A further message from the visitor. */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  try {
    const scope = await visitorScope(params);
    if (!isSameOrigin(request.headers)) throw new AppError("FORBIDDEN");
    const input = ((await readJsonBody(request)) ?? {}) as Body;
    const token = readCookie(request, visitorCookieName(scope.workspaceId)) ?? "";
    const message = await postVisitorMessage(scope, token, {
      clientMessageId: input.clientMessageId as string,
      body: input.body as string,
    });
    return jsonNoStore({ message });
  } catch (error) {
    return errorResponse(error);
  }
}
