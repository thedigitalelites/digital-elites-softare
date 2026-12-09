import { createHash, randomUUID } from "node:crypto";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { files } from "@/db/schema";
import { audit } from "@/lib/audit";
import { getCurrentUser, isReady } from "@/lib/auth";
import { canAccessFiles } from "@/lib/files-data";
import { cleanFileName, contentTypeFor, DEFAULT_MAX_UPLOAD_MB, isFileEntity, nextVersion, storageKeyFor } from "@/lib/files";
import { fileStore } from "@/lib/storage";
import { isUuid } from "@/lib/urls";
import { getWorkspace } from "@/lib/workspace";

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

class TooLarge extends Error {}

/**
 * Receives one file as the request body and attaches it to a record:
 * POST /api/files/upload?entity=task&id=<uuid>&name=<file name>
 * The bytes are streamed to storage while they are counted and hashed, so a
 * file larger than the workspace limit is cut off instead of being buffered.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || !isReady(user)) return json(401, { error: "Sign in to upload files." });

  // The session cookie is SameSite=Lax, which already keeps other sites from posting here; this is a second lock.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin && host && new URL(origin).host !== host) return json(403, { error: "This upload did not come from the app." });

  const url = new URL(request.url);
  const entity = url.searchParams.get("entity") ?? "";
  const entityId = url.searchParams.get("id") ?? "";
  if (!isFileEntity(entity) || !isUuid(entityId)) return json(400, { error: "That record could not be found." });
  if (!(await canAccessFiles(user, entity, entityId, "edit"))) return json(404, { error: "That record could not be found, or your role cannot add files to it." });

  const name = cleanFileName(url.searchParams.get("name") ?? "");
  const storage = fileStore();
  if (!storage.ready) return json(503, { error: storage.reason });
  if (!request.body) return json(400, { error: "The file is empty." });

  const ws = await getWorkspace();
  const limit = (ws?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB) * 1024 * 1024;
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limit) return json(413, { error: `That file is larger than the ${ws?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB} MB limit.` });

  const id = randomUUID();
  const key = storageKeyFor(entity, entityId, id, name);
  const contentType = contentTypeFor(name);
  const hash = createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > limit) return callback(new TooLarge());
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  const body = Readable.fromWeb(request.body as unknown as NodeWebStream<Uint8Array>);
  body.on("error", (err) => meter.destroy(err));
  try {
    await storage.store.put(key, body.pipe(meter), { contentType });
  } catch (err) {
    await storage.store.remove(key).catch(() => undefined);
    if (err instanceof TooLarge || size > limit) return json(413, { error: `That file is larger than the ${ws?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB} MB limit.` });
    console.error("upload failed:", err);
    return json(502, { error: "The file could not be stored. Try again." });
  }
  if (size === 0) {
    await storage.store.remove(key).catch(() => undefined);
    return json(400, { error: "The file is empty." });
  }

  try {
    const version = await db.transaction(async (tx) => {
      // Serialise uploads of the same name to the same record, so two at once get versions 1 and 2.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${entity}:${entityId}:${name.toLowerCase()}`}))`);
      const existing = await tx
        .select({ version: files.version })
        .from(files)
        .where(and(eq(files.entityType, entity), eq(files.entityId, entityId), sql`lower(${files.name}) = ${name.toLowerCase()}`));
      const next = nextVersion(existing.map((e) => e.version));
      await tx.insert(files).values({ id, entityType: entity, entityId, name, version: next, size, contentType, storageKey: key, sha256: hash.digest("hex"), uploadedBy: user.id });
      await audit(
        { actorId: user.id, action: "file.upload", entityType: "file", entityId: id, summary: `attached ${name}${next > 1 ? ` (version ${next})` : ""} to a ${entity}`, meta: { entity, entityId } },
        tx,
      );
      return next;
    });
    return json(201, { id, name, version });
  } catch (err) {
    await storage.store.remove(key).catch(() => undefined);
    console.error("recording the upload failed:", err);
    return json(500, { error: "The file was received but could not be recorded. Try again." });
  }
}
