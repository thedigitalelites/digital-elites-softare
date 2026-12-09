"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db/client";
import { customFieldEntityEnum, projects, tasks, type CustomFieldEntity, type CustomValues } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireStaff } from "@/lib/auth";
import { canUseCustom, fieldDefsFor, peopleForFields, storedCustomValues, writeCustomValues } from "@/lib/custom-field-data";
import { readCustomValues } from "@/lib/custom-fields";
import { listFiles } from "@/lib/files-data";
import { isFileEntity } from "@/lib/files";
import { fail, zId, type FormState } from "@/lib/forms";

const same = (a: CustomValues[string] | undefined, b: CustomValues[string] | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Saves the custom fields of one record. Only the fields the person may see
 * are read from the form; the rest (a money field, for someone who may not
 * see money there) stay exactly as stored.
 */
export async function saveCustomValuesAction(entity: string, recordId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  if (!(customFieldEntityEnum.enumValues as readonly string[]).includes(entity) || !zId.safeParse(recordId).success) return fail("That record could not be found.");
  const kind = entity as CustomFieldEntity;
  if (!canUseCustom(user, kind, "edit")) return fail("Your role can view this but not change it.");
  const existing = await storedCustomValues(kind, recordId);
  if (existing === null) return fail("That record no longer exists.");

  if (kind === "task" || kind === "project") {
    const [row] =
      kind === "task"
        ? await db.select({ archivedAt: projects.archivedAt }).from(tasks).innerJoin(projects, eq(tasks.projectId, projects.id)).where(eq(tasks.id, recordId)).limit(1)
        : await db.select({ archivedAt: projects.archivedAt }).from(projects).where(eq(projects.id, recordId)).limit(1);
    if (row?.archivedAt) return fail("This project is archived. Restore it to make changes.");
  }

  const defs = await fieldDefsFor(user, kind, recordId);
  if (defs.length === 0) return fail("There are no custom fields to save.");
  const people = defs.some((d) => d.type === "person") ? new Set((await peopleForFields()).map((p) => p.id)) : undefined;
  const files = defs.some((d) => d.type === "file") && isFileEntity(kind) ? new Set((await listFiles(user, kind, recordId)).map((f) => f.name)) : undefined;
  const read = readCustomValues(
    defs,
    (name) =>
      formData
        .getAll(name)
        .filter((v): v is string => typeof v === "string")
        .join(","),
    { people, files },
  );
  if ("error" in read) return fail(read.error);

  const next: CustomValues = { ...existing };
  const changes: Record<string, [unknown, unknown]> = {};
  const labels: string[] = [];
  for (const def of defs) {
    const before = existing[def.id];
    const after = read.values[def.id];
    if (same(before, after)) continue;
    if (after === undefined) delete next[def.id];
    else next[def.id] = after;
    changes[`cf_${def.id}`] = [before ?? null, after ?? null];
    labels.push(def.label);
  }
  if (labels.length === 0) return { ok: "No changes." };

  await writeCustomValues(kind, recordId, next);
  // Labels only: the values of money fields must not reach the audit log's readers.
  await audit({ actorId: user.id, action: `${kind}.update`, entityType: kind, entityId: recordId, summary: `changed ${labels.join(", ")}`, changes });
  refresh();
  return { ok: "Saved." };
}
