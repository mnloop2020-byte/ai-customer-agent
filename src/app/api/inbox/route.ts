import { inboxChanges, listInbox, type InboxFilter } from "@/modules/inbox/list";
import { AppError } from "@/shared/errors/app-error";
import { errorResponse, jsonNoStore } from "@/shared/http/responses";

const FILTER_PARAM: Record<string, InboxFilter> = { all: "all", unread: "unread", needs: "needsHuman" };

/**
 * The staff inbox list. `?since=…` → changes since the last poll (polling); without it → a page of 50
 * (`cursor` = the last conversation id shown, for "more"). `f=all|unread|needs`, `q` = search.
 * Session required (401 otherwise).
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const filter = FILTER_PARAM[params.get("f") ?? "all"];
    if (!filter) throw new AppError("VALIDATION");
    const q = params.get("q") ?? undefined;
    const since = params.get("since");
    if (since === null) {
      return jsonNoStore(await listInbox(request.headers, { filter, q, cursor: params.get("cursor") ?? undefined }));
    }
    return jsonNoStore(await inboxChanges(request.headers, { since, filter, q }));
  } catch (error) {
    return errorResponse(error);
  }
}
