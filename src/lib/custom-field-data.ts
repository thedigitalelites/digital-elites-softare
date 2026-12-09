import "server-only";
import { and, asc, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db/client";
import { clients, contacts, customFields, deals, employees, leads, projects, tasks, users, type CustomFieldEntity, type CustomValues } from "@/db/schema";
import type { SessionUser } from "./auth";
import { CUSTOM_MONEY_AREA, visibleDefs, type CustomFieldDef } from "./custom-fields";
import { can, seesMoney, type Action, type Area } from "./permissions";

/** The permission area that decides who may see and change the custom fields of each kind of record. */
const AREA_OF: Record<CustomFieldEntity, Area> = { client: "clients", project: "projects", task: "projects", deal: "deals", contact: "contacts", lead: "contacts", employee: "employees" };

export const canUseCustom = (user: SessionUser, entity: CustomFieldEntity, action: Action = "view"): boolean => can(user, AREA_OF[entity], action);

/** Every field of a kind of record, for settings. Callers have already checked the settings permission. */
export async function allFieldDefs(opts: { includeArchived?: boolean } = {}) {
  return db
    .select()
    .from(customFields)
    .where(opts.includeArchived ? undefined : isNull(customFields.archivedAt))
    .orderBy(asc(customFields.entity), asc(customFields.position), asc(customFields.createdAt));
}

/**
 * The fields of a kind of record that this person may see. Money fields are
 * left out for anyone who may not see money there, so they are never rendered,
 * never validated from a form, and never returned.
 */
export async function fieldDefsFor(user: SessionUser, entity: CustomFieldEntity, recordId?: string): Promise<CustomFieldDef[]> {
  if (!canUseCustom(user, entity)) return [];
  // A task also has the fields of its own project; a field of another project never applies.
  let scope = isNull(customFields.projectId);
  if (entity === "task" && recordId) {
    const [task] = await db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, recordId)).limit(1);
    if (task) scope = or(isNull(customFields.projectId), eq(customFields.projectId, task.projectId))!;
  }
  const rows = await db
    .select({ id: customFields.id, label: customFields.label, type: customFields.type, options: customFields.options })
    .from(customFields)
    .where(and(eq(customFields.entity, entity), isNull(customFields.archivedAt), scope))
    .orderBy(asc(customFields.position), asc(customFields.createdAt));
  return visibleDefs(rows, seesMoney(user, CUSTOM_MONEY_AREA[entity]));
}

const TABLES = { client: clients, project: projects, task: tasks, deal: deals, contact: contacts, lead: leads } as const;

/** The stored custom values of one record, or null when it does not exist. An employee is keyed by their user id. */
export async function storedCustomValues(entity: CustomFieldEntity, recordId: string): Promise<CustomValues | null> {
  if (entity === "employee") {
    const [row] = await db.select({ values: employees.customValues }).from(employees).where(eq(employees.userId, recordId)).limit(1);
    if (row) return row.values;
    // A team member with no employee record yet still has an (empty) set of fields.
    const [person] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, recordId), ne(users.role, "client")))
      .limit(1);
    return person ? {} : null;
  }
  const table = TABLES[entity];
  const [row] = await db.select({ values: table.customValues }).from(table).where(eq(table.id, recordId)).limit(1);
  return row ? row.values : null;
}

export async function writeCustomValues(entity: CustomFieldEntity, recordId: string, values: CustomValues): Promise<void> {
  if (entity === "employee") {
    await db.insert(employees).values({ userId: recordId, customValues: values }).onConflictDoUpdate({ target: employees.userId, set: { customValues: values, updatedAt: new Date() } });
    return;
  }
  const table = TABLES[entity];
  await db.update(table).set({ customValues: values }).where(eq(table.id, recordId));
}

/** Active team members, for person fields. */
export async function peopleForFields(): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.isActive, true), ne(users.role, "client")))
    .orderBy(asc(users.name));
}
