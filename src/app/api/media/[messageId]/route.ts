import { openMediaForStaff } from "@/modules/media/serve";

/**
 * A WhatsApp image or voice note for the staff screen (Part 3d). Signed-in members of the message's workspace
 * only; anything else — signed out included — is the same 404, so a guessed id reveals nothing. The file is
 * served inline with a fixed allow-listed type, nosniff and a sandboxing CSP: it can never run as a page.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ messageId: string }> }): Promise<Response> {
  const { messageId } = await params;
  try {
    const file = await openMediaForStaff(_request.headers, messageId);
    return new Response(file.stream, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.size),
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
        "Cache-Control": "private, max-age=3600",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  }
}
