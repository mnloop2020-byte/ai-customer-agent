import { MAX_WEBHOOK_BYTES, processWebhook } from "@/modules/whatsapp/webhook";
import { verifyChallenge } from "@/modules/whatsapp/signature";
import { env, whatsappConfigured } from "@/shared/config/env";
import { PayloadTooLargeError, readRawBody } from "@/shared/http/read-json";

// Meta's WhatsApp Cloud API webhook. Thin: verification and processing live in src/modules/whatsapp.
// WhatsApp not configured → 404 for both methods.

const notFound = () => new Response(null, { status: 404 });

/** Webhook verification: echo hub.challenge (text/plain) when the verify token matches, else 403. */
export async function GET(request: Request): Promise<Response> {
  if (!whatsappConfigured()) return notFound();
  const challenge = verifyChallenge(new URL(request.url).searchParams, env.WHATSAPP_VERIFY_TOKEN ?? "");
  if (challenge === null) return new Response(null, { status: 403 });
  return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

/** Messages and statuses. 200 only after inbound messages are committed; the response body is empty. */
export async function POST(request: Request): Promise<Response> {
  if (!whatsappConfigured()) return notFound();
  let raw: Buffer;
  try {
    raw = await readRawBody(request, MAX_WEBHOOK_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return new Response(null, { status: 413 });
    throw error;
  }
  const { status } = await processWebhook(raw, request.headers.get("x-hub-signature-256"));
  return new Response(null, { status });
}
