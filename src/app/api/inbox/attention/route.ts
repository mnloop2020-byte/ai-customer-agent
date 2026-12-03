import { countAttention } from "@/modules/inbox/list";
import { errorResponse, jsonNoStore } from "@/shared/http/responses";

/** The app-wide attention count (rail dot and tab title). Session required (401 otherwise). */
export async function GET(request: Request): Promise<Response> {
  try {
    return jsonNoStore({ count: await countAttention(request.headers) });
  } catch (error) {
    return errorResponse(error);
  }
}
