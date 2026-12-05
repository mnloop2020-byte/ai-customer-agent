import { staffMessagesAfter } from "@/modules/messaging/staff";
import { afterParam, errorResponse, jsonNoStore } from "@/shared/http/responses";

/**
 * New messages of a conversation for the staff screen (polling). Session required (401 otherwise).
 * `attended=1`: a person is at the pane, so the conversation does not alert while they watch.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ conversationId: string }> },
): Promise<Response> {
  try {
    const { conversationId } = await params;
    const after = afterParam(request);
    const attended = new URL(request.url).searchParams.get("attended") === "1";
    return jsonNoStore(await staffMessagesAfter(request.headers, conversationId, after, { attended }));
  } catch (error) {
    return errorResponse(error);
  }
}
