import { Readable } from "node:stream";
import { connection } from "next/server";
import { verifyLocalLink } from "@/lib/file-links";
import { contentDisposition, previewKind } from "@/lib/files";
import { fileStore } from "@/lib/storage";

/**
 * Serves a file for the local storage driver. There is no session check here
 * on purpose: the link itself is the permission, exactly like a signed link to
 * a bucket. It names one file, is signed with the app secret, and expires
 * minutes after it is made. A changed or expired link gets a 403.
 */
export async function GET(request: Request) {
  // Always answered per request: the reply depends on the link and on the clock.
  await connection();
  const storage = fileStore();
  if (!storage.ready || storage.store.driver !== "local") return new Response("Not found", { status: 404 });
  const link = verifyLocalLink(new URL(request.url).searchParams, Math.floor(Date.now() / 1000));
  if (!link) return new Response("This link has expired or is not valid.", { status: 403, headers: { "Cache-Control": "no-store" } });
  let stream: Readable;
  try {
    stream = await storage.store.get(link.key);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const inline = link.inline && previewKind(link.type) !== null;
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    headers: {
      "Content-Type": inline ? link.type : "application/octet-stream",
      "Content-Disposition": contentDisposition(link.name, inline),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'",
    },
  });
}
