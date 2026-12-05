import { countAttention, countPendingAlerts } from "@/modules/inbox/list";
import { errorResponse, jsonNoStore } from "@/shared/http/responses";

/**
 * The app-wide attention count (rail dot and tab title) and the number of conversations with an alert pending
 * (the in-app sound). Session required (401 otherwise).
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const [count, alerts] = await Promise.all([countAttention(request.headers), countPendingAlerts(request.headers)]);
    return jsonNoStore({ count, alerts });
  } catch (error) {
    return errorResponse(error);
  }
}
