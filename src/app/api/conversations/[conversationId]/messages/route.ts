import { staffMessagesAfter } from "@/modules/messaging/staff";
import { afterParam, errorResponse, jsonNoStore } from "@/shared/http/responses";

/** New messages of a conversation for the staff screen (polling). Session required (401 otherwise). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ conversationId: string }> },
): Promise<Response> {
  try {
    const { conversationId } = await params;
    const after = afterParam(request);
    return jsonNoStore(await staffMessagesAfter(request.headers, conversationId, after));
  } catch (error) {
    return errorResponse(error);
  }
}
