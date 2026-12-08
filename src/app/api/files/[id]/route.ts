import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { files } from "@/db/schema";
import { getCurrentUser, isReady } from "@/lib/auth";
import { canAccessFiles } from "@/lib/files-data";
import { isFileEntity, LINK_SECONDS, previewKind } from "@/lib/files";
import { fileStore } from "@/lib/storage";
import { isUuid } from "@/lib/urls";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Opens a file. The request is checked against the person's role and the
 * record the file belongs to, then redirected to a signed link that works for
 * five minutes. The bucket itself is never public. Add ?download=1 to save
 * the file instead of showing it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (!user || !isReady(user) || !isUuid(id)) return notFound();
  const [file] = await db.select().from(files).where(eq(files.id, id)).limit(1);
  if (!file || !isFileEntity(file.entityType)) return notFound();
  if (!(await canAccessFiles(user, file.entityType, file.entityId, "view"))) return notFound();
  const storage = fileStore();
  if (!storage.ready) return new Response(storage.reason, { status: 503 });
  const wantsDownload = new URL(request.url).searchParams.get("download") === "1";
  const link = await storage.store.signedUrl(file.storageKey, {
    expiresIn: LINK_SECONDS,
    fileName: file.name,
    contentType: file.contentType,
    // Only images and PDF are ever shown in the browser; everything else is saved.
    inline: !wantsDownload && previewKind(file.contentType) !== null,
  });
  return new Response(null, { status: 302, headers: { Location: link, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
