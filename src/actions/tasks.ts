"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { comments, priorityEnum, taskAssignees, tasks } from "@/db/schema";
import { audit, notify } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, zId, zName, zText, type FormState } from "@/lib/forms";
import { isIsoDate, parseDuration } from "@/lib/format";
import { ARCHIVED, GONE, createTask, firstStatus, loadTask, setTaskAssignees, updateTask, type TaskChange } from "@/lib/ops/tasks";

const zDateOrNull = z
  .string()
  .nullable()
  .refine((v) => v === null || isIsoDate(v), "Enter a valid date.");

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
  const result = await createTask(user, parsed.data);
  if (!result.ok) return fail(result.error);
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
  const { estimate, ...rest } = parsed.data;
  const change: TaskChange = { ...rest };
  if (estimate !== undefined) {
    const minutes = estimate.trim() === "" ? null : parseDuration(estimate);
    if (estimate.trim() !== "" && minutes === null) return fail("Write the estimate like 2h 30m, 45m or 1.5.");
    change.estimateMinutes = minutes;
  }
  const result = await updateTask(user, taskId, change);
  if (!result.ok) return fail(result.error);
  if (!result.value.changed) return { ok: "No changes." };
  refresh();
  return { ok: "Saved." };
}

/** Board drag and drop: a new status, a new place in the column, or both. */
export async function moveTaskAction(taskId: string, statusId: string, position: number): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!Number.isFinite(position) || Math.abs(position) > 1e12) return fail("That position is not valid.");
  if (!zId.safeParse(statusId).success) return fail("That status no longer exists in this project.");
  const result = await updateTask(user, taskId, { statusId, position });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Moved." };
}

/** Tick or untick a task: moves it to the project's first done or first not-started status. */
export async function setTaskDoneAction(taskId: string, done: boolean): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const found = await loadTask(taskId);
  if (!found) return fail(GONE);
  if (found.projectArchivedAt) return fail(ARCHIVED);
  if ((found.task.completedAt !== null) === done) return { ok: "No changes." };
  const status = await firstStatus(found.task.projectId, done ? "done" : "todo");
  if (!status) return fail("This project has no status for that. Add one in the project settings.");
  const result = await updateTask(user, taskId, { statusId: status.id });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Saved." };
}

export async function setAssigneesAction(taskId: string, userIds: string[]): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.array(zId).max(25).safeParse(userIds);
  if (!parsed.success) return fail("Those people could not be found.");
  const result = await setTaskAssignees(user, taskId, parsed.data);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: result.value.added ? "Assignees saved and notified." : "Assignees saved." };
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
