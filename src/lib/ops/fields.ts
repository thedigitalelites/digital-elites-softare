/**
 * Setting one field on a record, and handing a record to a person. Used by
 * automations ("update a field", "assign"). Each change is validated the same
 * way the screens validate it and leaves the same audit entry. Imports
 * nothing from Next.js.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { clients, contacts, customFields, deals, leads, pipelineStages, projects, tasks, type CustomFieldEntity, type CustomValues } from "@/db/schema";
import { canUseSales } from "../access";
import type { EntityKey } from "../automation/catalog";
import { writeAudit } from "../audit-log";
import { readCustomValues, type CustomFieldDef } from "../custom-fields";
import { isIsoDate } from "../format";
import { notify } from "../notify";
import { activeUserIdsWhere } from "../role-data";
import { dealRef } from "../sales";
import { setTaskAssignees, statusByName, updateTask, type OpActor, type OpResult } from "./tasks";

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
const done = (detail: string): { ok: true; value: string } => ({ ok: true, value: detail });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
const PROJECT_STATUSES = ["planned", "active", "on_hold", "completed"] as const;

const dateOrNull = (value: string): string | null | undefined => (value === "" ? null : isIsoDate(value) ? value : undefined);

async function setCustomValue(entity: CustomFieldEntity, recordId: string, fieldId: string, value: string, actor: OpActor): Promise<OpResult<string>> {
  const [def] = await db
    .select({ id: customFields.id, label: customFields.label, type: customFields.type, options: customFields.options })
    .from(customFields)
    .where(and(eq(customFields.id, fieldId), eq(customFields.entity, entity), isNull(customFields.archivedAt)))
    .limit(1);
  if (!def) return no("That custom field no longer exists.");
  const read = readCustomValues([def as CustomFieldDef], () => value);
  if ("error" in read) return no(read.error);
  const table = { task: tasks, project: projects, client: clients, contact: contacts, lead: leads, deal: deals }[entity as "task"];
  const [row] = await db.select({ values: table.customValues }).from(table).where(eq(table.id, recordId)).limit(1);
  if (!row) return no("The record no longer exists.");
  const next: CustomValues = { ...row.values };
  delete next[def.id];
  Object.assign(next, read.values);
  await db.transaction(async (tx) => {
    await tx.update(table).set({ customValues: next }).where(eq(table.id, recordId));
    await writeAudit(
      {
        actorId: actor.id,
        action: `${entity}.update`,
        entityType: entity as "task",
        entityId: recordId,
        summary: `set ${def.label} to ${value || "nothing"}`,
        changes: { [`cf_${def.id}`]: [row.values?.[def.id] ?? null, read.values[def.id] ?? null] },
        origin: actor.origin,
        via: actor.id ? undefined : actor.name,
      },
      tx,
    );
  });
  return done(`Set ${def.label} to "${value}".`);
}

/**
 * Sets one field. `field` is the key from the catalog ("due_date") or a
 * custom field ("cf_<id>"); `value` is text, already merged.
 */
export async function setField(actor: OpActor, entity: EntityKey, id: string, field: string, rawValue: string): Promise<OpResult<string>> {
  const value = rawValue.trim();
  if (field.startsWith("cf_")) {
    if (entity === "invoice" || entity === "expense") return no("That kind of record has no custom fields.");
    return setCustomValue(entity, id, field.slice(3), value, actor);
  }
  const audit = (action: string, summary: string, changes: Record<string, [unknown, unknown]>) =>
    writeAudit({ actorId: actor.id, action, entityType: entity, entityId: id, summary, changes, origin: actor.origin, via: actor.id ? undefined : actor.name });

  if (entity === "task") {
    const [task] = await db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return no("That task no longer exists.");
    let result;
    if (field === "title") result = value ? await updateTask(actor, id, { title: value.slice(0, 300) }) : no("A task needs a name.");
    else if (field === "description") result = await updateTask(actor, id, { description: value.slice(0, 20_000) });
    else if (field === "status") {
      const status = await statusByName(task.projectId, value);
      result = status ? await updateTask(actor, id, { statusId: status.id }) : no(`This project has no status called "${value}".`);
    } else if (field === "priority") {
      const priority = PRIORITIES.find((p) => p === value.toLowerCase());
      result = priority ? await updateTask(actor, id, { priority }) : no(`"${value}" is not a priority. Use urgent, high, normal or low.`);
    } else if (field === "start_date" || field === "due_date") {
      const day = dateOrNull(value);
      result = day === undefined ? no(`"${value}" is not a date. Use YYYY-MM-DD or {{today+3}}.`) : await updateTask(actor, id, field === "due_date" ? { dueDate: day } : { startDate: day });
    } else return no("That field cannot be set by an automation.");
    return result.ok ? done(`Set ${field.replace("_", " ")} to "${value}".`) : result;
  }

  if (entity === "project") {
    const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!row) return no("That project no longer exists.");
    const set: Partial<typeof projects.$inferInsert> = {};
    let before: unknown;
    if (field === "name") {
      if (!value) return no("A project needs a name.");
      [before, set.name] = [row.name, value.slice(0, 120)];
    } else if (field === "description") [before, set.description] = [row.description, value.slice(0, 5000)];
    else if (field === "status") {
      const status = PROJECT_STATUSES.find((s) => s === value.toLowerCase().replace(/ /g, "_"));
      if (!status) return no(`"${value}" is not a project status. Use planned, active, on hold or completed.`);
      [before, set.status] = [row.status, status];
    } else if (field === "start_date" || field === "due_date") {
      const day = dateOrNull(value);
      if (day === undefined) return no(`"${value}" is not a date. Use YYYY-MM-DD or {{today+3}}.`);
      if (field === "due_date") [before, set.dueDate] = [row.dueDate, day];
      else [before, set.startDate] = [row.startDate, day];
    } else return no("That field cannot be set by an automation.");
    await db.update(projects).set(set).where(eq(projects.id, id));
    await audit("project.update", `set the ${field.replace("_", " ")} of ${row.name} to ${value || "nothing"}`, { [field]: [before, Object.values(set)[0]] });
    return done(`Set ${field.replace("_", " ")} to "${value}".`);
  }

  if (entity === "client") {
    const [row] = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
    if (!row) return no("That client no longer exists.");
    const column = { name: "name", contact_name: "contactName", contact_email: "contactEmail", phone: "phone", website: "website" }[field] as "name" | undefined;
    if (!column) return no("That field cannot be set by an automation.");
    if (field === "name" && !value) return no("A client needs a name.");
    if (field === "contact_email" && value && !EMAIL.test(value)) return no(`"${value}" is not a valid email address.`);
    await db
      .update(clients)
      .set({ [column]: value.slice(0, 200) })
      .where(eq(clients.id, id));
    await audit("client.update", `set the ${field.replace("_", " ")} of ${row.name} to ${value || "nothing"}`, { [field]: [row[column], value] });
    return done(`Set ${field.replace("_", " ")} to "${value}".`);
  }

  if (entity === "contact") {
    const [row] = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
    if (!row) return no("That contact no longer exists.");
    const column = { name: "name", email: "email", phone: "phone", job_title: "jobTitle" }[field] as "name" | undefined;
    if (!column) return no("That field cannot be set by an automation.");
    if (field === "name" && !value) return no("A contact needs a name.");
    if (field === "email" && value && !EMAIL.test(value)) return no(`"${value}" is not a valid email address.`);
    await db
      .update(contacts)
      .set({ [column]: value.slice(0, 200) })
      .where(eq(contacts.id, id));
    await audit("contact.update", `set the ${field.replace("_", " ")} of ${row.name} to ${value || "nothing"}`, { [field]: [row[column], value] });
    return done(`Set ${field.replace("_", " ")} to "${value}".`);
  }

  if (entity === "lead") {
    const [row] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    if (!row) return no("That lead no longer exists.");
    if (field === "status") {
      const status = (["new", "working"] as const).find((s) => s === value.toLowerCase());
      if (!status) return no("An automation can set a lead to new or working. Converting and disqualifying are done by a person.");
      if (row.status === "converted") return no("A converted lead cannot be changed.");
      await db.update(leads).set({ status, disqualifiedReason: "", updatedAt: new Date() }).where(eq(leads.id, id));
      await audit("lead.status", `marked the lead ${row.name} as ${status}`, { status: [row.status, status] });
      return done(`Set status to "${status}".`);
    }
    const column = { name: "name", email: "email", phone: "phone", company: "companyName", source: "source" }[field] as "name" | undefined;
    if (!column) return no("That field cannot be set by an automation.");
    if (field === "name" && !value) return no("A lead needs a name.");
    if (field === "email" && value && !EMAIL.test(value)) return no(`"${value}" is not a valid email address.`);
    await db
      .update(leads)
      .set({ [column]: value.slice(0, 200), updatedAt: new Date() })
      .where(eq(leads.id, id));
    await audit("lead.update", `set the ${field} of the lead ${row.name} to ${value || "nothing"}`, { [field]: [row[column], value] });
    return done(`Set ${field} to "${value}".`);
  }

  if (entity === "deal") {
    const [row] = await db.select().from(deals).where(eq(deals.id, id)).limit(1);
    if (!row) return no("That deal no longer exists.");
    const ref = dealRef(row.number);
    if (field === "stage") {
      if (row.status !== "open") return no("A closed deal keeps the stage it closed in.");
      const [stage] = await db
        .select()
        .from(pipelineStages)
        .where(sql`lower(${pipelineStages.name}) = ${value.toLowerCase()}`)
        .limit(1);
      if (!stage) return no(`The pipeline has no stage called "${value}".`);
      if (stage.id === row.stageId) return done(`Already in ${stage.name}.`);
      const [from] = await db.select({ name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, row.stageId)).limit(1);
      await db.update(deals).set({ stageId: stage.id, updatedAt: new Date() }).where(eq(deals.id, id));
      await audit("deal.stage", `moved ${ref} ${row.title} to ${stage.name}`, { stage: [from?.name ?? "", stage.name] });
      return done(`Moved to ${stage.name}.`);
    }
    const set: Partial<typeof deals.$inferInsert> = { updatedAt: new Date() };
    let before: unknown;
    if (field === "title") {
      if (!value) return no("A deal needs a name.");
      [before, set.title] = [row.title, value.slice(0, 160)];
    } else if (field === "source") [before, set.source] = [row.source, value.slice(0, 80)];
    else if (field === "expected_close_date") {
      const day = dateOrNull(value);
      if (day === undefined) return no(`"${value}" is not a date. Use YYYY-MM-DD or {{today+3}}.`);
      [before, set.expectedCloseDate] = [row.expectedCloseDate, day];
    } else return no("That field cannot be set by an automation.");
    await db.update(deals).set(set).where(eq(deals.id, id));
    await audit("deal.update", `updated the deal ${ref} ${row.title}`, { [field]: [before, value] });
    return done(`Set ${field.replace(/_/g, " ")} to "${value}".`);
  }

  return no("That kind of record cannot be changed by an automation.");
}

/** Hands a task to people, or a deal, lead or contact to one owner. */
export async function assignRecord(actor: OpActor, entity: EntityKey, id: string, userIds: string[]): Promise<OpResult<string>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return no("There was nobody to assign: the people chosen could not be found for this record.");
  if (entity === "task") {
    const result = await setTaskAssignees(actor, id, ids);
    return result.ok ? done(`Assigned ${ids.length} ${ids.length === 1 ? "person" : "people"}.`) : result;
  }
  const allowed = await activeUserIdsWhere(canUseSales);
  const ownerId = ids.find((candidate) => allowed.includes(candidate));
  if (!ownerId) return no("The person chosen cannot own sales records: their role does not include Sales.");
  const audit = (action: string, summary: string, before: string | null) =>
    writeAudit({ actorId: actor.id, action, entityType: entity, entityId: id, summary, changes: { owner: [before, ownerId] }, origin: actor.origin, via: actor.id ? undefined : actor.name });

  if (entity === "deal") {
    const [row] = await db.select().from(deals).where(eq(deals.id, id)).limit(1);
    if (!row) return no("That deal no longer exists.");
    if (row.ownerId === ownerId) return done("Already owned by that person.");
    await db.update(deals).set({ ownerId, updatedAt: new Date() }).where(eq(deals.id, id));
    await audit("deal.update", `changed the owner of ${dealRef(row.number)} ${row.title}`, row.ownerId);
    await notify({ userIds: [ownerId], actorId: actor.id, event: "assigned", module: "sales", title: `You own the deal ${dealRef(row.number)} ${row.title}`, link: `/sales/deals/${id}` });
    return done("Owner set.");
  }
  if (entity === "lead") {
    const [row] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    if (!row) return no("That lead no longer exists.");
    if (row.ownerId === ownerId) return done("Already owned by that person.");
    await db.update(leads).set({ ownerId, updatedAt: new Date() }).where(eq(leads.id, id));
    await audit("lead.update", `changed the owner of the lead ${row.name}`, row.ownerId);
    await notify({ userIds: [ownerId], actorId: actor.id, event: "lead_assigned", module: "sales", title: `New lead for you: ${row.name}`, link: `/sales/leads/${id}` });
    return done("Owner set.");
  }
  if (entity === "contact") {
    const [row] = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
    if (!row) return no("That contact no longer exists.");
    if (row.ownerId === ownerId) return done("Already owned by that person.");
    await db.update(contacts).set({ ownerId }).where(eq(contacts.id, id));
    await audit("contact.update", `changed the owner of the contact ${row.name}`, row.ownerId);
    return done("Owner set.");
  }
  return no("Only tasks, deals, leads and contacts can be assigned.");
}
