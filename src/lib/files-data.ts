/**
 * Who may see and change the files on a record, and the list of them. A file
 * follows its record: whoever may see the task, client or invoice may fetch
 * its files, and whoever may edit it may add and remove them. Client users see
 * none; files are internal until client visibility arrives with the Client Hub.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { clients, deals, files, invoices, projects, tasks, users } from "@/db/schema";
import { can } from "./access";
import type { SessionUser } from "./auth";
import type { FileEntity } from "./files";
import type { Area } from "./permissions";

const AREA_OF: Record<FileEntity, Area> = { task: "projects", project: "projects", client: "clients", deal: "deals", employee: "employees", invoice: "invoices" };

/** Whether the record exists and the person's role lets them view (or edit) it. */
export async function canAccessFiles(user: SessionUser, entityType: FileEntity, entityId: string, mode: "view" | "edit"): Promise<boolean> {
  if (user.role === "client") return false;
  if (!can(user, AREA_OF[entityType], mode)) return false;
  switch (entityType) {
    case "task": {
      const [row] = await db.select({ archivedAt: projects.archivedAt }).from(tasks).innerJoin(projects, eq(tasks.projectId, projects.id)).where(eq(tasks.id, entityId)).limit(1);
      return Boolean(row) && (mode === "view" || row.archivedAt === null);
    }
    case "project": {
      const [row] = await db.select({ archivedAt: projects.archivedAt }).from(projects).where(eq(projects.id, entityId)).limit(1);
      return Boolean(row) && (mode === "view" || row.archivedAt === null);
    }
    case "client": {
      const [row] = await db.select({ lifecycle: clients.lifecycle }).from(clients).where(eq(clients.id, entityId)).limit(1);
      // A prospect is a Sales record, as on the client page.
      return Boolean(row) && (row.lifecycle === "client" || can(user, "contacts"));
    }
    case "deal": {
      const [row] = await db.select({ id: deals.id }).from(deals).where(eq(deals.id, entityId)).limit(1);
      return Boolean(row);
    }
    case "employee": {
      const [row] = await db.select({ role: users.role }).from(users).where(eq(users.id, entityId)).limit(1);
      return Boolean(row) && row.role !== "client";
    }
    case "invoice": {
      const [row] = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, entityId)).limit(1);
      return Boolean(row);
    }
  }
}

export type FileItem = { id: string; name: string; version: number; size: number; contentType: string; uploadedByName: string | null; createdAt: Date };
export type FileGroup = FileItem & { older: FileItem[] };

/** The files on a record, newest version of each name first, with earlier versions under it. Empty when the person may not see the record. */
export async function listFiles(user: SessionUser, entityType: FileEntity, entityId: string): Promise<FileGroup[]> {
  if (!(await canAccessFiles(user, entityType, entityId, "view"))) return [];
  const rows = await db
    .select({ id: files.id, name: files.name, version: files.version, size: files.size, contentType: files.contentType, uploadedByName: users.name, createdAt: files.createdAt })
    .from(files)
    .leftJoin(users, eq(files.uploadedBy, users.id))
    .where(and(eq(files.entityType, entityType), eq(files.entityId, entityId)))
    .orderBy(desc(files.createdAt), desc(files.version));
  const groups = new Map<string, FileGroup>();
  for (const row of rows) {
    const key = row.name.toLowerCase();
    const group = groups.get(key);
    if (!group) groups.set(key, { ...row, older: [] });
    else if (row.version > group.version) groups.set(key, { ...row, older: [{ ...group }, ...group.older] });
    else group.older.push(row);
  }
  return [...groups.values()].map((g) => ({ ...g, older: g.older.sort((a, b) => b.version - a.version) }));
}
