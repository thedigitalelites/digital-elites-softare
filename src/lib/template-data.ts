import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { templates } from "@/db/schema";
import { templateRoles } from "./project-templates";
import type { TemplateKind } from "./templates";

export async function listTemplates(opts: { includeArchived?: boolean } = {}) {
  return db
    .select()
    .from(templates)
    .where(opts.includeArchived ? undefined : isNull(templates.archivedAt))
    .orderBy(asc(templates.kind), asc(templates.name));
}

export async function getTemplate(id: string) {
  const [row] = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  return row ?? null;
}

/** Names of the active templates of one kind, for pickers. Holds nothing private, so any team member may read it. */
export async function templateOptions(kind: TemplateKind) {
  const rows = await db
    .select({ id: templates.id, name: templates.name, data: templates.data })
    .from(templates)
    .where(and(eq(templates.kind, kind), isNull(templates.archivedAt)))
    .orderBy(asc(templates.name));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    count: row.data.items?.length ?? 0,
    roles: templateRoles(row.data),
    automations: row.data.automations ?? [],
    qaRequired: row.data.qaRequired === true,
  }));
}
