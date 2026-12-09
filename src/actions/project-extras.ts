"use server";

import { and, eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { customFields, folders, priorityEnum, projectMembers, projects, savedViews, taskAssignees, taskTypes, templates, users } from "@/db/schema";
import { can } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { fail, firstIssue, formValues, zId, zName, type FormState } from "@/lib/forms";
import { isIsoDate } from "@/lib/format";
import { setTaskArchived } from "@/lib/ops/task-extras";
import { canSeePrivateProject } from "@/lib/project-data";
import { activeStaff, setTaskAssignees, updateTask, type TaskChange } from "@/lib/ops/tasks";
import { getToday } from "@/lib/workspace";

const idOk = (value: unknown): value is string => zId.safeParse(value).success;
const gone = "That project no longer exists.";

// Folders --------------------------------------------------------------------

export async function createFolderAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  const parsed = zName("Folder name", 60).safeParse(formValues(formData).name);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${folders.position}), -1) + 1` }).from(folders);
    const [row] = await db.insert(folders).values({ name: parsed.data, position: next }).returning({ id: folders.id });
    await audit({ actorId: user.id, action: "project.update", entityType: "project", entityId: row.id, summary: `created the folder ${parsed.data}` });
  } catch (err) {
    if (isUniqueViolation(err)) return fail("There is already a folder with that name.");
    throw err;
  }
  refresh();
  return { ok: "Folder added." };
}

/** Removes a folder. Its projects stay, with no folder. */
export async function deleteFolderAction(folderId: string): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  if (!idOk(folderId)) return fail("That folder no longer exists.");
  const [row] = await db.delete(folders).where(eq(folders.id, folderId)).returning({ name: folders.name });
  if (!row) return fail("That folder no longer exists.");
  await audit({ actorId: user.id, action: "project.update", entityType: "project", entityId: folderId, summary: `deleted the folder ${row.name}` });
  refresh();
  return { ok: "Folder removed. Its projects now have no folder." };
}

// Where a project lives and who is on it ----------------------------------------

const placeSchema = z.object({ folderId: zId.nullable(), isPrivate: z.boolean() });

export async function setProjectPlaceAction(projectId: string, input: z.input<typeof placeSchema>): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = placeSchema.safeParse(input);
  if (!idOk(projectId) || !parsed.success) return fail(gone);
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return fail(gone);
  if (parsed.data.folderId) {
    const [folder] = await db.select({ id: folders.id }).from(folders).where(eq(folders.id, parsed.data.folderId)).limit(1);
    if (!folder) return fail("That folder no longer exists.");
  }
  await db.transaction(async (tx) => {
    await tx.update(projects).set({ folderId: parsed.data.folderId, isPrivate: parsed.data.isPrivate }).where(eq(projects.id, projectId));
    // Whoever makes a project private stays on it.
    if (parsed.data.isPrivate && !project.isPrivate) await tx.insert(projectMembers).values({ projectId, userId: user.id }).onConflictDoNothing();
    const said = [
      parsed.data.isPrivate !== project.isPrivate ? (parsed.data.isPrivate ? "made it private" : "opened it to the whole team") : null,
      parsed.data.folderId !== project.folderId ? "moved it to another folder" : null,
    ].filter(Boolean);
    if (said.length) await audit({ actorId: user.id, action: "project.update", entityType: "project", entityId: projectId, summary: `${project.name}: ${said.join(", ")}` }, tx);
  });
  refresh();
  return { ok: "Saved." };
}

export async function setProjectMembersAction(projectId: string, userIds: string[]): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.array(zId).max(100).safeParse(userIds);
  if (!idOk(projectId) || !parsed.success) return fail("Those people could not be found.");
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return fail(gone);
  const wanted = [...new Set(parsed.data)];
  const valid = await activeStaff(wanted);
  if (valid.length !== wanted.length) return fail("Only active team members can be on a project.");
  // On a private project, removing yourself would lock you out without warning.
  if (project.isPrivate && project.leadId !== user.id && !can(user, "settings", "edit") && !wanted.includes(user.id)) {
    return fail("You cannot take yourself off a private project. Ask the project lead or an admin.");
  }
  await db.transaction(async (tx) => {
    const before = await tx.select({ userId: projectMembers.userId, role: projectMembers.role }).from(projectMembers).where(eq(projectMembers.projectId, projectId));
    const roleOf = new Map(before.map((b) => [b.userId, b.role]));
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    if (valid.length) await tx.insert(projectMembers).values(valid.map((v) => ({ projectId, userId: v.id, role: roleOf.get(v.id) ?? "" })));
    await audit(
      { actorId: user.id, action: "project.update", entityType: "project", entityId: projectId, summary: `${project.name}: set the team to ${valid.map((v) => v.name).sort().join(", ") || "nobody"}` },
      tx,
    );
  });
  refresh();
  return { ok: "Team saved." };
}

// Saved views ------------------------------------------------------------------

const VIEW_PARAMS = ["view", "assignee", "priority", "list", "type", "tag", "q", "group", "sort", "cols"];

export async function saveViewAction(projectId: string, name: string, params: string, shared: boolean): Promise<FormState> {
  const user = await requireCan("projects");
  const parsed = zName("View name", 60).safeParse(name);
  if (!idOk(projectId)) return fail(gone);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  // A view is saved on a project the person can open: a private project they are not on does not exist for them.
  const [project] = await db.select({ id: projects.id, isPrivate: projects.isPrivate, leadId: projects.leadId }).from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project || !(await canSeePrivateProject(user, project))) return fail(gone);
  // Only the settings of a view are kept: never an open task or anything else in the address.
  const kept = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(params)) if (VIEW_PARAMS.includes(key) && value.length <= 200) kept.set(key, value);
  // Sharing a view with everyone on the project is for people who can edit it.
  const share = shared && can(user, "projects", "edit");
  await db.insert(savedViews).values({ projectId, ownerId: user.id, name: parsed.data, params: kept.toString(), shared: share });
  refresh();
  return { ok: share ? "View saved and shared with the project." : "View saved for you." };
}

export async function deleteViewAction(viewId: string): Promise<FormState> {
  const user = await requireCan("projects");
  if (!idOk(viewId)) return fail("That view no longer exists.");
  const [view] = await db.select().from(savedViews).where(eq(savedViews.id, viewId)).limit(1);
  if (!view) return fail("That view no longer exists.");
  const [home] = await db.select({ id: projects.id, isPrivate: projects.isPrivate, leadId: projects.leadId }).from(projects).where(eq(projects.id, view.projectId)).limit(1);
  if (!home || !(await canSeePrivateProject(user, home))) return fail("That view no longer exists.");
  if (view.ownerId !== user.id && !can(user, "projects", "delete")) return fail("Only the person who saved a view, or a project lead, can remove it.");
  await db.delete(savedViews).where(eq(savedViews.id, viewId));
  refresh();
  return { ok: "View removed." };
}

// Timeline and workload ----------------------------------------------------------

/** The timeline's drag: new start and due dates for a task. */
export async function rescheduleTaskAction(taskId: string, startDate: string | null, dueDate: string | null): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId)) return fail("That task no longer exists.");
  if ((startDate !== null && !isIsoDate(startDate)) || (dueDate !== null && !isIsoDate(dueDate))) return fail("Those dates are not valid.");
  const { today } = await getToday();
  const result = await updateTask(user, taskId, { startDate, dueDate }, { today });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: `${result.value.ref} rescheduled.` };
}

/** The workload view's drag: hands a task from one person to another. */
export async function reassignTaskAction(taskId: string, fromUserId: string, toUserId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId) || !idOk(fromUserId) || !idOk(toUserId)) return fail("That task no longer exists.");
  if (fromUserId === toUserId) return { ok: "No changes." };
  const current = await db.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, taskId));
  const next = [...new Set(current.map((c) => c.userId).filter((id) => id !== fromUserId).concat(toUserId))];
  const result = await setTaskAssignees(user, taskId, next);
  if (!result.ok) return fail(result.error);
  refresh();
  const [to] = await db.select({ name: users.name }).from(users).where(eq(users.id, toUserId)).limit(1);
  return { ok: `Reassigned to ${to?.name ?? "them"}.` };
}

/** Hours a person can take on in a week. Empty goes back to the usual 40. */
export async function setCapacityAction(userId: string, hours: string): Promise<FormState> {
  const actor = await requireCan("projects", "delete");
  if (!idOk(userId)) return fail("That person could not be found.");
  const text = hours.trim();
  if (text !== "" && (!/^\d+(\.\d+)?$/.test(text) || Number(text) > 100)) return fail("Enter the hours in a week, for example 40.");
  const minutes = text === "" ? null : Math.round(Number(text) * 60);
  const [row] = await db.update(users).set({ weeklyCapacityMinutes: minutes }).where(eq(users.id, userId)).returning({ name: users.name });
  if (!row) return fail("That person could not be found.");
  await audit({ actorId: actor.id, action: "user.update", entityType: "user", entityId: userId, summary: `set ${row.name}'s weekly capacity to ${minutes === null ? "the usual 40 hours" : `${text} hours`}` });
  refresh();
  return { ok: "Saved." };
}

// Bulk edit --------------------------------------------------------------------

const bulkSchema = z
  .object({
    statusId: zId,
    priority: z.enum(priorityEnum.enumValues),
    dueDate: z
      .string()
      .nullable()
      .refine((v) => v === null || isIsoDate(v), "Enter a valid date."),
    listId: zId.nullable(),
    typeId: zId.nullable(),
    assigneeId: zId,
    archive: z.literal(true),
  })
  .partial()
  .strict();

/** One change applied to every ticked task. Each task goes through the same rules as a change made by hand. */
export async function bulkUpdateTasksAction(taskIds: string[], input: z.input<typeof bulkSchema>): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const ids = z.array(zId).min(1, "Tick at least one task.").max(200, "Change up to 200 tasks at a time.").safeParse(taskIds);
  if (!ids.success) return fail(firstIssue(ids.error));
  const parsed = bulkSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { assigneeId, archive, ...rest } = parsed.data;
  const change: TaskChange = rest;
  if (Object.keys(change).length === 0 && !assigneeId && !archive) return fail("Choose what to change.");
  const { today } = await getToday();
  let changed = 0;
  const refused: string[] = [];
  for (const id of [...new Set(ids.data)]) {
    if (Object.keys(change).length > 0) {
      const result = await updateTask(user, id, change, { today });
      if (!result.ok) {
        refused.push(result.error);
        continue;
      }
    }
    if (assigneeId) {
      const current = await db.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, id));
      const result = await setTaskAssignees(user, id, [...new Set([...current.map((c) => c.userId), assigneeId])]);
      if (!result.ok) {
        refused.push(result.error);
        continue;
      }
    }
    if (archive) {
      const result = await setTaskArchived(user, id, true);
      if (!result.ok) {
        refused.push(result.error);
        continue;
      }
    }
    changed += 1;
  }
  refresh();
  const tail = refused.length ? ` ${refused.length} could not be changed: ${[...new Set(refused)].join(" ")}` : "";
  if (changed === 0) return fail(`Nothing was changed.${tail}`);
  return { ok: `Changed ${changed} task${changed === 1 ? "" : "s"}.${tail}` };
}

// Task types -------------------------------------------------------------------

/** Who reviews a kind of task, and which QA checklist goes with it. */
export async function setTaskTypeQaAction(typeId: string, input: { reviewerId: string | null; qaTemplateId: string | null }): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!idOk(typeId)) return fail("That kind of task no longer exists.");
  const reviewerId = input.reviewerId && idOk(input.reviewerId) ? input.reviewerId : null;
  const qaTemplateId = input.qaTemplateId && idOk(input.qaTemplateId) ? input.qaTemplateId : null;
  if (reviewerId && (await activeStaff([reviewerId])).length === 0) return fail("Only an active team member can review.");
  if (qaTemplateId) {
    const [template] = await db.select({ id: templates.id }).from(templates).where(and(eq(templates.id, qaTemplateId), eq(templates.kind, "checklist"))).limit(1);
    if (!template) return fail("That checklist template no longer exists.");
  }
  const [row] = await db.update(taskTypes).set({ reviewerId, qaTemplateId }).where(eq(taskTypes.id, typeId)).returning({ name: taskTypes.name });
  if (!row) return fail("That kind of task no longer exists.");
  await audit({ actorId: user.id, action: "workspace.update", entityType: "workspace", entityId: typeId, summary: `changed the QA reviewer or checklist for ${row.name} tasks` });
  refresh();
  return { ok: "Saved." };
}

export async function createTaskTypeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const parsed = zName("Type name", 40).safeParse(formValues(formData).name);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${taskTypes.position}), -1) + 1` }).from(taskTypes);
    const [row] = await db.insert(taskTypes).values({ name: parsed.data, position: next }).returning({ id: taskTypes.id });
    await audit({ actorId: user.id, action: "workspace.update", entityType: "workspace", entityId: row.id, summary: `added the task type ${parsed.data}` });
  } catch (err) {
    if (isUniqueViolation(err)) return fail("There is already a type with that name.");
    throw err;
  }
  refresh();
  return { ok: "Type added." };
}

// Custom fields of one project ---------------------------------------------------

const PROJECT_FIELD_TYPES = ["text", "number", "date", "checkbox", "url"] as const;

/** A field that only this project's tasks have. */
export async function addProjectFieldAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  const values = formValues(formData);
  const label = zName("Field name", 80).safeParse(values.label);
  const type = z.enum(PROJECT_FIELD_TYPES).safeParse(values.type);
  if (!idOk(values.projectId)) return fail(gone);
  if (!label.success) return fail(firstIssue(label.error));
  if (!type.success) return fail("Choose the kind of field.");
  const [project] = await db.select({ name: projects.name }).from(projects).where(eq(projects.id, values.projectId)).limit(1);
  if (!project) return fail(gone);
  const existing = await db.select({ label: customFields.label }).from(customFields).where(and(eq(customFields.entity, "task"), eq(customFields.projectId, values.projectId)));
  if (existing.some((f) => f.label.toLowerCase() === label.data.toLowerCase())) return fail("This project already has a field with that name.");
  if (existing.length >= 30) return fail("A project holds up to 30 fields of its own.");
  await db.insert(customFields).values({ entity: "task", label: label.data, type: type.data, projectId: values.projectId, position: existing.length });
  await audit({ actorId: user.id, action: "project.update", entityType: "project", entityId: values.projectId, summary: `${project.name}: added the task field ${label.data}` });
  refresh();
  return { ok: "Field added. It shows on every task of this project." };
}

export async function removeProjectFieldAction(fieldId: string): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  if (!idOk(fieldId)) return fail("That field no longer exists.");
  const [field] = await db.select().from(customFields).where(eq(customFields.id, fieldId)).limit(1);
  if (!field?.projectId) return fail("That field no longer exists.");
  // Archived, not deleted: the values tasks already hold are kept.
  await db.update(customFields).set({ archivedAt: new Date() }).where(eq(customFields.id, fieldId));
  await audit({ actorId: user.id, action: "project.update", entityType: "project", entityId: field.projectId, summary: `removed the task field ${field.label}` });
  refresh();
  return { ok: "Field removed. Values already entered are kept in case it is added back." };
}
