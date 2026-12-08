/**
 * Puts the ready-made automations (and the task list one of them uses) into
 * the database, switched off. Run after the migrations; safe to run again,
 * because each entry is keyed and existing ones are left as they are.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { automations, roles, templates } from "@/db/schema";
import { LIBRARY, LIBRARY_TASK_LISTS } from "./library";

export async function ensureLibrary(): Promise<{ added: number }> {
  const roleRows = await db.select({ id: roles.id, key: roles.key }).from(roles);
  const roleIds: Record<string, string | undefined> = Object.fromEntries(roleRows.filter((r) => r.key).map((r) => [r.key as string, r.id]));

  const taskLists: Record<string, string | undefined> = {};
  for (const list of LIBRARY_TASK_LISTS) {
    const [existing] = await db
      .select({ id: templates.id })
      .from(templates)
      .where(and(eq(templates.kind, "task_list"), eq(templates.name, list.name), isNull(templates.archivedAt)))
      .limit(1);
    if (existing) taskLists[list.key] = existing.id;
    else {
      const [row] = await db.insert(templates).values({ kind: "task_list", name: list.name, description: list.description, data: list.data }).returning({ id: templates.id });
      taskLists[list.key] = row.id;
    }
  }

  let added = 0;
  for (const entry of LIBRARY) {
    const built = entry.build({ roles: roleIds, taskLists });
    if (!built) continue;
    const rows = await db
      .insert(automations)
      .values({ name: entry.name, description: entry.description, module: entry.module, enabled: false, templateKey: entry.key, ...built })
      .onConflictDoNothing({ target: automations.templateKey })
      .returning({ id: automations.id });
    added += rows.length;
  }
  return { added };
}
