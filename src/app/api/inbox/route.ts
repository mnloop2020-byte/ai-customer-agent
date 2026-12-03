import { inboxChanges, type InboxFilter } from "@/modules/inbox/list";
import { AppError } from "@/shared/errors/app-error";
import { errorResponse, jsonNoStore } from "@/shared/http/responses";

const FILTER_PARAM: Record<string, InboxFilter> = { all: "all", unread: "unread", needs: "needsHuman" };

/** Inbox changes since `since` for the staff screen (polling). Session required (401 otherwise). */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const f = params.get("f") ?? "all";
    const filter = FILTER_PARAM[f];
    if (!filter) throw new AppError("VALIDATION");
    return jsonNoStore(await inboxChanges(request.headers, { since: params.get("since") ?? "", filter, q: params.get("q") ?? undefined }));
  } catch (error) {
    return errorResponse(error);
  }
}
