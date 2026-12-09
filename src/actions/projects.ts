"use server";

import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import {
  automations,
  clients,
  folders,
  lists,
  projectStatusEnum,
  projects,
  statusCategoryEnum,
  statuses,
  tasks,
  templates,
  users,
  workspace,
} from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { isHexColor } from "@/lib/brand";
import { isUniqueViolation } from "@/lib/db-errors";
import { todayInZone } from "@/lib/format";
import { canSwitchAutomation } from "@/lib/automation/access";
import { applyProjectTemplate } from "@/lib/ops/templates";
import { templateRoles } from "@/lib/project-templates";
import { insertProject } from "@/lib/project-create";
import {
  fail,
  firstIssue,
  formValues,
  zCheckbox,
  zId,
  zName,
  zOptionalDate,
  zOptionalId,
  zText,
  type FormState,
} from "@/lib/forms";


// Clients --------------------------------------------------------------------

const clientSchema = z.object({
  name: zName("Client name"),
  contactName: zText(120),
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid contact email."),
  phone: zText(40),
  website: zText(200),
  notes: zText(5000),
});

export async function createClientAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("clients", "create");
  const parsed = clientSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [row] = await db
    .insert(clients)
    .values({ ...parsed.data, createdBy: user.id })
    .returning({ id: clients.id });
  await audit({
    actorId: user.id,
    action: "client.create",
    entityType: "client",
    entityId: row.id,
    summary: `added the client ${parsed.data.name}`,
  });
  redirect(`/clients/${row.id}`);
}

export async function updateClientAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("clients", "edit");
  const parsed = clientSchema.extend({ id: zId }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, ...values } = parsed.data;
  const updated = await db.update(clients).set(values).where(eq(clients.id, id)).returning({ id: clients.id });
  if (updated.length === 0) return fail("That client no longer exists.");
  await audit({
    actorId: user.id,
    action: "client.update",
    entityType: "client",
    entityId: id,
    summary: `updated the client ${values.name}`,
  });
  refresh();
  return { ok: "Client saved." };
}

export async function setClientArchivedAction(clientId: string, archived: boolean): Promise<FormState> {
  const user = await requireCan("clients", "delete");
  if (!zId.safeParse(clientId).success) return fail("That client could not be found.");
  const [row] = await db
    .update(clients)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(clients.id, clientId))
    .returning({ name: clients.name });
  if (!row) return fail("That client no longer exists.");
  await audit({
    actorId: user.id,
    action: archived ? "client.archive" : "client.restore",
    entityType: "client",
    entityId: clientId,
    summary: `${archived ? "archived" : "restored"} the client ${row.name}`,
  });
  refresh();
  return { ok: archived ? "Client archived." : "Client restored." };
}

// Projects -------------------------------------------------------------------

const projectKey = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2,6}$/, "The key is 2 to 6 letters, for example WEB.");

const createProjectSchema = z.object({
  name: zName("Project name"),
  key: projectKey,
  clientId: zOptionalId,
  dueDate: zOptionalDate,
  description: zText(5000),
  templateId: zOptionalId.optional().transform((v) => v ?? null),
  startDate: zOptionalDate.optional().transform((v) => v ?? null),
  folderId: zOptionalId.optional().transform((v) => v ?? null),
});

export async function createProjectAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "create");
  const parsed = createProjectSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { templateId, startDate, folderId, ...values } = parsed.data;
  if (folderId) {
    const [folder] = await db.select({ id: folders.id }).from(folders).where(eq(folders.id, folderId)).limit(1);
    if (!folder) return fail("That folder no longer exists.");
  }

  let template: typeof templates.$inferSelect | undefined;
  if (templateId) {
    [template] = await db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.kind, "project"), isNull(templates.archivedAt)))
      .limit(1);
    if (!template) return fail("That project template no longer exists.");
  }

  let projectId: string;
  try {
    projectId = await db.transaction(async (tx) => {
      const id = await insertProject(tx, values, user.id);
      if (folderId) await tx.update(projects).set({ folderId }).where(eq(projects.id, id));
      return id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail(`The key ${values.key} is already used by another project.`);
    throw err;
  }
  if (template) {
    const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
    const [client] = values.clientId ? await db.select({ name: clients.name }).from(clients).where(eq(clients.id, values.clientId)).limit(1) : [];
    const today = todayInZone(ws?.timezone ?? "UTC");
    // The form sends one "team.<n>" field per role of the template, in the template's order.
    const roles = templateRoles(template.data);
    const team: Record<string, string | undefined> = {};
    roles.forEach((role, index) => {
      const picked = formData.get(`team.${index}`);
      if (typeof picked === "string" && zId.safeParse(picked).success) team[role] = picked;
    });
    // Only the automations this person may switch on are switched on for them.
    const asked = formData.getAll("automation").filter((v): v is string => typeof v === "string");
    const rows = asked.length ? await db.select({ templateKey: automations.templateKey, module: automations.module }).from(automations) : [];
    const switchOn = asked.filter((key) => rows.some((row) => row.templateKey === key && canSwitchAutomation(user, row)));
    // The project exists by now; a task that cannot be made is reported on the project rather than undoing it.
    await applyProjectTemplate(
      user,
      projectId,
      template.data,
      { project: { name: values.name, key: values.key }, client: { name: client?.name ?? "" } },
      { today, from: startDate ?? today, team, switchOn, projectName: values.name, dueDateGiven: values.dueDate !== null, currency: ws?.currency ?? "USD", workspaceName: ws?.name ?? "" },
    );
  } else if (startDate) {
    await db.update(projects).set({ startDate }).where(eq(projects.id, projectId));
  }
  redirect(`/projects/${projectId}`);
}

const updateProjectSchema = z.object({
  id: zId,
  name: zName("Project name"),
  description: zText(5000),
  status: z.enum(projectStatusEnum.enumValues),
  clientId: zOptionalId,
  startDate: zOptionalDate,
  dueDate: zOptionalDate,
  budgetHours: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d+(\.\d+)?$/.test(v) && Number(v) <= 100000), "Enter the budget in hours, for example 120."),
  clientVisible: zCheckbox,
  leadId: zOptionalId.optional().transform((v) => v ?? null),
});

export async function updateProjectAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = updateProjectSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, budgetHours, ...values } = parsed.data;
  if (values.startDate && values.dueDate && values.dueDate < values.startDate) {
    return fail("The due date is before the start date.");
  }
  if (values.clientVisible && !values.clientId) {
    return fail("Choose a client before sharing the project with the client portal.");
  }
  if (values.leadId) {
    const [lead] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, values.leadId), eq(users.isActive, true), ne(users.role, "client")))
      .limit(1);
    if (!lead) return fail("The project lead must be an active team member.");
  }
  const [before] = await db
    .select({ status: projects.status, leadId: projects.leadId, dueDate: projects.dueDate, startDate: projects.startDate })
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  if (!before) return fail("That project no longer exists.");
  const changes: Record<string, [unknown, unknown]> = {};
  if (before.status !== values.status) changes.status = [before.status, values.status];
  if (before.leadId !== values.leadId) changes.lead = [before.leadId, values.leadId];
  if (before.dueDate !== values.dueDate) changes.due_date = [before.dueDate, values.dueDate];
  if (before.startDate !== values.startDate) changes.start_date = [before.startDate, values.startDate];
  await db
    .update(projects)
    .set({ ...values, budgetMinutes: budgetHours === "" ? null : Math.round(Number(budgetHours) * 60) })
    .where(eq(projects.id, id));
  await audit({
    actorId: user.id,
    action: "project.update",
    entityType: "project",
    entityId: id,
    summary: `updated the project ${values.name}`,
    meta: { status: values.status, clientVisible: values.clientVisible },
    changes,
  });
  refresh();
  return { ok: "Project saved." };
}

export async function setProjectArchivedAction(projectId: string, archived: boolean): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  if (!zId.safeParse(projectId).success) return fail("That project could not be found.");
  const [row] = await db
    .update(projects)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(projects.id, projectId))
    .returning({ name: projects.name });
  if (!row) return fail("That project no longer exists.");
  await audit({
    actorId: user.id,
    action: archived ? "project.archive" : "project.restore",
    entityType: "project",
    entityId: projectId,
    summary: `${archived ? "archived" : "restored"} the project ${row.name}`,
  });
  if (archived) redirect("/projects");
  refresh();
  return { ok: "Project restored." };
}

// Lists ----------------------------------------------------------------------

export async function addListAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.object({ projectId: zId, name: zName("List name", 60) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { projectId, name } = parsed.data;
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return fail("That project no longer exists.");
  const [{ next }] = await db
    .select({ next: sql<number>`coalesce(max(${lists.position}), -1) + 1` })
    .from(lists)
    .where(eq(lists.projectId, projectId));
  await db.insert(lists).values({ projectId, name, position: next });
  await audit({
    actorId: user.id,
    action: "project.list_add",
    entityType: "project",
    entityId: projectId,
    summary: `added the list ${name}`,
  });
  refresh();
  return { ok: "List added." };
}

export async function deleteListAction(listId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!zId.safeParse(listId).success) return fail("That list could not be found.");
  const [row] = await db.delete(lists).where(eq(lists.id, listId)).returning();
  if (!row) return fail("That list no longer exists.");
  await audit({
    actorId: user.id,
    action: "project.list_delete",
    entityType: "project",
    entityId: row.projectId,
    summary: `deleted the list ${row.name}; its tasks stay in the project`,
  });
  refresh();
  return { ok: "List deleted." };
}

// Statuses -------------------------------------------------------------------

const statusFields = {
  name: zName("Status name", 40),
  category: z.enum(statusCategoryEnum.enumValues),
  color: z.string().refine(isHexColor, "Pick a colour."),
};

export async function addStatusAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.object({ projectId: zId, ...statusFields }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { projectId, ...values } = parsed.data;
  const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return fail("That project no longer exists.");
  const [{ next }] = await db
    .select({ next: sql<number>`coalesce(max(${statuses.position}), -1) + 1` })
    .from(statuses)
    .where(eq(statuses.projectId, projectId));
  await db.insert(statuses).values({ projectId, ...values, position: next });
  await audit({
    actorId: user.id,
    action: "project.status_add",
    entityType: "project",
    entityId: projectId,
    summary: `added the status ${values.name}`,
  });
  refresh();
  return { ok: "Status added." };
}

export async function updateStatusAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.object({ id: zId, ...statusFields }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, ...values } = parsed.data;

  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(statuses).where(eq(statuses.id, id)).limit(1);
    if (!current) return fail("That status no longer exists.");
    if (current.category !== values.category) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(statuses)
        .where(
          and(
            eq(statuses.projectId, current.projectId),
            eq(statuses.category, current.category),
            ne(statuses.id, id),
          ),
        );
      if (n === 0 && current.category !== "in_progress") {
        return fail(
          current.category === "done"
            ? "A project needs at least one status that counts as done."
            : "A project needs at least one status that counts as not started.",
        );
      }
    }
    await tx.update(statuses).set(values).where(eq(statuses.id, id));
    // Keep each task's completion in step with what its status now means.
    if (current.category !== values.category) {
      await tx
        .update(tasks)
        .set({ completedAt: values.category === "done" ? new Date() : null })
        .where(eq(tasks.statusId, id));
    }
    await audit(
      {
        actorId: user.id,
        action: "project.status_update",
        entityType: "project",
        entityId: current.projectId,
        summary: `updated the status ${values.name}`,
      },
      tx,
    );
    return { ok: "Status saved." } satisfies FormState;
  });
  refresh();
  return result;
}

export async function deleteStatusAction(statusId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!zId.safeParse(statusId).success) return fail("That status could not be found.");
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(statuses).where(eq(statuses.id, statusId)).limit(1);
    if (!current) return fail("That status no longer exists.");
    const [{ used }] = await tx
      .select({ used: sql<number>`count(*)::int` })
      .from(tasks)
      .where(eq(tasks.statusId, statusId));
    if (used > 0) {
      return fail(`${used} ${used === 1 ? "task uses" : "tasks use"} this status. Move them to another status first.`);
    }
    if (current.category !== "in_progress") {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(statuses)
        .where(
          and(
            eq(statuses.projectId, current.projectId),
            eq(statuses.category, current.category),
            ne(statuses.id, statusId),
          ),
        );
      if (n === 0) return fail("This is the last status of its kind, so it has to stay.");
    }
    await tx.delete(statuses).where(eq(statuses.id, statusId));
    await audit(
      {
        actorId: user.id,
        action: "project.status_delete",
        entityType: "project",
        entityId: current.projectId,
        summary: `deleted the status ${current.name}`,
      },
      tx,
    );
    return { ok: "Status deleted." } satisfies FormState;
  });
  refresh();
  return result;
}
