import { createHash, timingSafeEqual } from "node:crypto";
import { runSweep } from "@/modules/whatsapp/sweep";
import { env } from "@/shared/config/env";
import { jsonNoStore } from "@/shared/http/responses";

/**
 * The every-minute sweep (spec §5.6), called by the host's cron or `npm run sweep:loop`.
 * CRON_SECRET unset → 404 (the route does not exist); `Authorization: Bearer <CRON_SECRET>` required → else 401.
 * Idempotent: calling it more often is safe. Returns the counts only.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = env.CRON_SECRET;
  if (!secret) return new Response(null, { status: 404 });
  // Both sides hashed first: equal lengths for timingSafeEqual, and the compare reveals nothing about the secret.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const given = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) return new Response(null, { status: 401 });
  return jsonNoStore(await runSweep());
}
