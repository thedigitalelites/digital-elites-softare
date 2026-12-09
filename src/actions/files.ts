"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db/client";
import { clients, files, projects, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan, requireStaff } from "@/lib/auth";
import { canAccessFiles } from "@/lib/files-data";
import { isDriveUrl, isFileEntity } from "@/lib/files";
import { fail, zId, type FormState } from "@/lib/forms";
import { fileStore } from "@/lib/storage";

/** Removes one version of a file, from the record and from storage. Needs permission to edit the record. */
export async function deleteFileAction(fileId: string): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(fileId).success) return fail("That file could not be found.");
  const [file] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  if (!file || !isFileEntity(file.entityType)) return fail("That file no longer exists.");
  if (!(await canAccessFiles(user, file.entityType, file.entityId, "edit"))) return fail("Your role cannot remove files here.");
  const storage = fileStore();
  if (!storage.ready) return fail(storage.reason);
  await db.transaction(async (tx) => {
    await tx.delete(files).where(eq(files.id, file.id));
    await audit({ actorId: user.id, action: "file.delete", entityType: "file", entityId: file.id, summary: `removed ${file.name}${file.version > 1 ? ` (version ${file.version})` : ""} from a ${file.entityType}`, meta: { entity: file.entityType, entityId: file.entityId } }, tx);
  });
  // The row is gone first: a failure here leaves an orphaned object, never a listed file that cannot be opened.
  await storage.store.remove(file.storageKey).catch((err) => console.error("could not remove the stored file:", err));
  refresh();
  return { ok: "Removed." };
}

/** Sets or clears the Google Drive folder linked to a client or a project. */
export async function setDriveLinkAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const kind = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  const url = String(formData.get("driveUrl") ?? "").trim();
  if ((kind !== "client" && kind !== "project") || !zId.safeParse(id).success) return fail("That record could not be found.");
  const user = await requireCan(kind === "client" ? "clients" : "projects", "edit");
  if (!isDriveUrl(url)) return fail("Paste the address of a Google Drive folder or Google doc, starting with https://drive.google.com or https://docs.google.com.");
  if (!(await canAccessFiles(user, kind, id, "edit"))) return fail("That record could not be found.");
  if (kind === "client") await db.update(clients).set({ driveUrl: url }).where(eq(clients.id, id));
  else await db.update(projects).set({ driveUrl: url }).where(eq(projects.id, id));
  await audit({ actorId: user.id, action: `${kind}.drive_link`, entityType: kind, entityId: id, summary: url ? `linked a Google Drive folder to a ${kind}` : `removed the Google Drive link from a ${kind}` });
  refresh();
  return { ok: url ? "Linked." : "Link removed." };
}

/** Sets the largest file anyone may upload, in megabytes. */
export async function setUploadLimitAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const mb = Number(String(formData.get("maxUploadMb") ?? "").trim());
  if (!Number.isInteger(mb) || mb < 1 || mb > 5000) return fail("Enter a whole number of megabytes between 1 and 5000.");
  await db.update(workspace).set({ maxUploadMb: mb }).where(eq(workspace.id, 1));
  await audit({ actorId: user.id, action: "workspace.upload_limit", entityType: "workspace", entityId: "1", summary: `set the upload limit to ${mb} MB` });
  refresh();
  return { ok: "Saved." };
}
