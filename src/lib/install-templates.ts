/**
 * Puts the service templates and QA checklists into the database. Run after
 * the migrations; safe to run again, because each one is keyed and existing
 * ones are left as they are (renamed, edited or archived).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { taskTypes, templates } from "@/db/schema";
import { QA_CHECKLISTS, SERVICE_TEMPLATES } from "./project-templates";

export async function ensureServiceTemplates(): Promise<{ added: number }> {
  let added = 0;
  for (const seed of [...SERVICE_TEMPLATES, ...QA_CHECKLISTS]) {
    const rows = await db
      .insert(templates)
      .values({ kind: seed.kind, name: seed.name, description: seed.description, data: seed.data, seedKey: seed.key })
      .onConflictDoNothing({ target: templates.seedKey })
      .returning({ id: templates.id });
    added += rows.length;
  }
  // Each QA checklist is tied to its task type, unless that type already has one.
  for (const checklist of QA_CHECKLISTS) {
    const [template] = await db.select({ id: templates.id }).from(templates).where(eq(templates.seedKey, checklist.key)).limit(1);
    if (!template) continue;
    await db
      .update(taskTypes)
      .set({ qaTemplateId: template.id })
      .where(and(sql`lower(${taskTypes.name}) = ${checklist.forType.toLowerCase()}`, isNull(taskTypes.qaTemplateId)));
  }
  return { added };
}
