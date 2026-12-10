import { openMediaForStaff } from "@/modules/media/serve";

/**
 * A WhatsApp image or voice note for the staff screen (Part 3d). Signed-in members of the message's workspace
 * only; anything else — signed out included — is the same 404, so a guessed id reveals nothing. The file is
 * served inline with a fixed allow-listed type, nosniff and a sandboxing CSP: it can never run as a page.
 * One byte range (Safari's audio player needs it) is answered 206 with Content-Range.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ messageId: string }> }): Promise<Response> {
  const { messageId } = await params;
  try {
    const file = await openMediaForStaff(_request.headers, messageId);
    const part = file.range;
    return new Response(file.stream, {
      status: part ? 206 : 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(part ? part.end - part.start + 1 : file.size),
        ...(part ? { "Content-Range": `bytes ${part.start}-${part.end}/${file.size}` } : {}),
        "Accept-Ranges": "bytes",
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
