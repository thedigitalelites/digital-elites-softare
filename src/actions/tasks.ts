"use server";

import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import {
  comments,
  lists,
  priorityEnum,
  projects,
  statuses,
  taskAssignees,
  tasks,
  users,
  type StatusCategory,
} from "@/db/schema";
import { audit, notify } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, zId, zName, zText, type FormState } from "@/lib/forms";
import { formatDate, formatMinutes, isIsoDate, parseDuration } from "@/lib/format";

const ARCHIVED = "This project is archived. Restore it to make changes.";
const GONE = "That task no longer exists.";

const zDateOrNull = z
  .string()
  .nullable()
  .refine((v) => v === null || isIsoDate(v), "Enter a valid date.");

/** The task with the bits of its project that every mutation needs. */
async function loadTask(taskId: string) {
  if (!zId.safeParse(taskId).success) return null;
  const [row] = await db
    .select({
      task: tasks,
      projectKey: projects.key,
      projectArchivedAt: projects.archivedAt,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!row) return null;
  return { ...row, ref: `${row.projectKey}-${row.task.number}` };
}

async function statusInProject(statusId: string, projectId: string) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.id, statusId), eq(statuses.projectId, projectId)))
    .limit(1);
  return row ?? null;
}

async function firstStatus(projectId: string, category: StatusCategory) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, projectId), eq(statuses.category, category)))
    .orderBy(asc(statuses.position))
    .limit(1);
  return row ?? null;
}

const taskLink = (projectId: string, taskId: string) => `/projects/${projectId}?task=${taskId}`;

// Create ---------------------------------------------------------------------

const createSchema = z.object({
  projectId: zId,
  title: zName("Task name", 300),
  statusId: zId.nullish(),
  listId: zId.nullish(),
  parentId: zId.nullish(),
  dueDate: zDateOrNull.optional(),
});

export async function createTaskAction(input: z.input<typeof createSchema>): Promise<FormState> {
  const user = await requireCan("projects", "create");
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { projectId, title, parentId, dueDate } = parsed.data;
  let { statusId, listId } = parsed.data;

  let parent: typeof tasks.$inferSelect | null = null;
  if (parentId) {
    [parent = null] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, parentId), eq(tasks.projectId, projectId)))
      .limit(1);
    if (!parent) return fail("The parent task no longer exists.");
    if (parent.parentId) return fail("Subtasks cannot have their own subtasks yet.");
    listId = parent.listId;
  }

  const status = statusId ? await statusInProject(statusId, projectId) : await firstStatus(projectId, "todo");
  if (!status) return fail("That status no longer exists in this project.");
  statusId = status.id;

  if (listId) {
    const [list] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.projectId, projectId)))
      .limit(1);
    if (!list) listId = null;
  }

  const created = await db.transaction(async (tx) => {
    // Taking the next number and bumping the counter in one statement keeps numbers unique.
    const [project] = await tx
      .update(projects)
      .set({ taskSeq: sql`${projects.taskSeq} + 1` })
      .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)))
      .returning({ number: projects.taskSeq, key: projects.key });
    if (!project) return null;
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${tasks.position}), 0) + 1000` })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    const [task] = await tx
      .insert(tasks)
      .values({
        projectId,
        listId: listId ?? null,
        parentId: parentId ?? null,
        number: project.number,
        title,
        statusId: status.id,
        dueDate: dueDate ?? null,
        position: next,
        completedAt: status.category === "done" ? new Date() : null,
        createdBy: user.id,
      })
      .returning({ id: tasks.id });
    await audit(
      {
        actorId: user.id,
        action: "task.create",
        entityType: "task",
        entityId: task.id,
        summary: `created ${project.key}-${project.number} ${title}`,
      },
      tx,
    );
    return task;
  });
  if (!created) return fail(ARCHIVED);
  refresh();
  return { ok: "Task added." };
}

// Update ---------------------------------------------------------------------

const patchSchema = z
  .object({
    title: zName("Task name", 300),
    description: zText(20000),
    statusId: zId,
    priority: z.enum(priorityEnum.enumValues),
    startDate: zDateOrNull,
    dueDate: zDateOrNull,
    /** Typed duration such as "2h 30m". An empty string clears the estimate. */
    estimate: z.string().max(20),
    listId: zId.nullable(),
    clientVisible: z.boolean(),
  })
  .partial()
  .strict();

export type TaskPatch = z.input<typeof patchSchema>;

export async function updateTaskAction(taskId: string, patch: TaskPatch): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;
  const p = parsed.data;

  const set: Partial<typeof tasks.$inferInsert> = {};
  const changes: string[] = [];

  if (p.title !== undefined && p.title !== task.title) {
    set.title = p.title;
    changes.push("renamed it");
  }
  if (p.description !== undefined && p.description !== task.description) {
    set.description = p.description;
    changes.push("edited the description");
  }
  if (p.statusId !== undefined && p.statusId !== task.statusId) {
    const status = await statusInProject(p.statusId, task.projectId);
    if (!status) return fail("That status no longer exists in this project.");
    set.statusId = status.id;
    set.completedAt = status.category === "done" ? (task.completedAt ?? new Date()) : null;
    changes.push(`moved it to ${status.name}`);
  }
  if (p.priority !== undefined && p.priority !== task.priority) {
    set.priority = p.priority;
    changes.push(`set priority to ${p.priority}`);
  }
  const startDate = p.startDate !== undefined ? p.startDate : task.startDate;
  const dueDate = p.dueDate !== undefined ? p.dueDate : task.dueDate;
  if (startDate && dueDate && dueDate < startDate) return fail("The due date is before the start date.");
  if (p.startDate !== undefined && p.startDate !== task.startDate) {
    set.startDate = p.startDate;
    changes.push(p.startDate ? `set the start date to ${formatDate(p.startDate)}` : "cleared the start date");
  }
  if (p.dueDate !== undefined && p.dueDate !== task.dueDate) {
    set.dueDate = p.dueDate;
    changes.push(p.dueDate ? `set the due date to ${formatDate(p.dueDate)}` : "cleared the due date");
  }
  if (p.estimate !== undefined) {
    const minutes = p.estimate.trim() === "" ? null : parseDuration(p.estimate);
    if (p.estimate.trim() !== "" && minutes === null) {
      return fail("Write the estimate like 2h 30m, 45m or 1.5.");
    }
    if (minutes !== task.estimateMinutes) {
      set.estimateMinutes = minutes;
      changes.push(minutes ? `set the estimate to ${formatMinutes(minutes)}` : "cleared the estimate");
    }
  }
  if (p.listId !== undefined && p.listId !== task.listId) {
    if (p.listId) {
      const [list] = await db
        .select({ id: lists.id })
        .from(lists)
        .where(and(eq(lists.id, p.listId), eq(lists.projectId, task.projectId)))
        .limit(1);
      if (!list) return fail("That list no longer exists in this project.");
    }
    set.listId = p.listId;
    changes.push("moved it to another list");
  }
  if (p.clientVisible !== undefined && p.clientVisible !== task.clientVisible) {
    set.clientVisible = p.clientVisible;
    changes.push(p.clientVisible ? "made it visible to the client" : "hid it from the client");
  }

  if (changes.length === 0) return { ok: "No changes." };
  await db
    .update(tasks)
    .set({ ...set, updatedAt: new Date() })
    .where(eq(tasks.id, task.id));
  await audit({
    actorId: user.id,
    action: "task.update",
    entityType: "task",
    entityId: task.id,
    summary: `${ref}: ${changes.join(", ")}`,
  });
  refresh();
  return { ok: "Saved." };
}

/** Board drag and drop: a new status, a new place in the column, or both. */
export async function moveTaskAction(taskId: string, statusId: string, position: number): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!Number.isFinite(position) || Math.abs(position) > 1e12) return fail("That position is not valid.");
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;
  const status = await statusInProject(statusId, task.projectId);
  if (!status) return fail("That status no longer exists in this project.");

  const statusChanged = status.id !== task.statusId;
  await db
    .update(tasks)
    .set({
      statusId: status.id,
      position,
      updatedAt: new Date(),
      ...(statusChanged
        ? { completedAt: status.category === "done" ? (task.completedAt ?? new Date()) : null }
        : {}),
    })
    .where(eq(tasks.id, task.id));
  if (statusChanged) {
    await audit({
      actorId: user.id,
      action: "task.update",
      entityType: "task",
      entityId: task.id,
      summary: `${ref}: moved it to ${status.name}`,
    });
  }
  refresh();
  return { ok: "Moved." };
}

/** Tick or untick a task: moves it to the project's first done or first not-started status. */
export async function setTaskDoneAction(taskId: string, done: boolean): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;
  if ((task.completedAt !== null) === done) return { ok: "No changes." };
  const status = await firstStatus(task.projectId, done ? "done" : "todo");
  if (!status) return fail("This project has no status for that. Add one in the project settings.");
  await db
    .update(tasks)
    .set({ statusId: status.id, completedAt: done ? new Date() : null, updatedAt: new Date() })
    .where(eq(tasks.id, task.id));
  await audit({
    actorId: user.id,
    action: "task.update",
    entityType: "task",
    entityId: task.id,
    summary: `${ref}: moved it to ${status.name}`,
  });
  refresh();
  return { ok: "Saved." };
}

export async function setAssigneesAction(taskId: string, userIds: string[]): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.array(zId).max(25).safeParse(userIds);
  if (!parsed.success) return fail("Those people could not be found.");
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;

  const wanted = [...new Set(parsed.data)];
  const valid = wanted.length
    ? await db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(and(inArray(users.id, wanted), eq(users.isActive, true), ne(users.role, "client")))
    : [];
  if (valid.length !== wanted.length) return fail("Only active team members can be assigned.");

  const added = await db.transaction(async (tx) => {
    const before = await tx
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, task.id));
    const had = new Set(before.map((b) => b.userId));
    await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, task.id));
    if (valid.length) {
      await tx.insert(taskAssignees).values(valid.map((v) => ({ taskId: task.id, userId: v.id })));
    }
    await tx.update(tasks).set({ updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await audit(
      {
        actorId: user.id,
        action: "task.assign",
        entityType: "task",
        entityId: task.id,
        summary: valid.length
          ? `${ref}: assigned it to ${valid.map((v) => v.name).join(", ")}`
          : `${ref}: removed all assignees`,
      },
      tx,
    );
    const newly = valid.filter((v) => !had.has(v.id)).map((v) => v.id);
    await notify(
      {
        userIds: newly,
        actorId: user.id,
        event: "assigned",
        module: "projects",
        title: `${user.name} assigned you ${ref}: ${task.title}`,
        link: taskLink(task.projectId, task.id),
      },
      tx,
    );
    return newly.length;
  });
  refresh();
  return { ok: added ? "Assignees saved and notified." : "Assignees saved." };
}

export async function deleteTaskAction(taskId: string): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;
  await db.delete(tasks).where(eq(tasks.id, task.id));
  // Logged against the project, because the task's own history goes with it.
  await audit({
    actorId: user.id,
    action: "task.delete",
    entityType: "project",
    entityId: task.projectId,
    summary: `deleted ${ref} ${task.title}`,
  });
  refresh();
  return { ok: "Task deleted." };
}

// Comments -------------------------------------------------------------------

export async function addCommentAction(taskId: string, body: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = zText(5000).min(1, "Write a comment first.").safeParse(body);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  const { task, ref } = found;

  await db.transaction(async (tx) => {
    await tx.insert(comments).values({ taskId: task.id, authorId: user.id, body: parsed.data });
    const assignees = await tx
      .select({ userId: taskAssignees.userId })
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, task.id));
    await notify(
      {
        userIds: [...assignees.map((a) => a.userId), ...(task.createdBy ? [task.createdBy] : [])],
        actorId: user.id,
        event: "comment",
        module: "projects",
        title: `${user.name} commented on ${ref}: ${task.title}`,
        link: taskLink(task.projectId, task.id),
      },
      tx,
    );
    await audit(
      {
        actorId: user.id,
        action: "task.comment",
        entityType: "task",
        entityId: task.id,
        summary: `${ref}: commented`,
      },
      tx,
    );
  });
  refresh();
  return { ok: "Comment added." };
}
