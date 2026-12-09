"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { priorityEnum, tasks } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, zId, zName, zText, type FormState } from "@/lib/forms";
import { isIsoDate, parseDuration } from "@/lib/format";
import { getToday } from "@/lib/workspace";
import { openBlockers } from "@/lib/ops/task-extras";
import { ARCHIVED, GONE, addComment, createTask, firstStatus, loadTask, setTaskAssignees, updateTask, type TaskChange } from "@/lib/ops/tasks";

const zDateOrNull = z
  .string()
  .nullable()
  .refine((v) => v === null || isIsoDate(v), "Enter a valid date.");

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
    clientTitle: zText(300),
    typeId: zId.nullable(),
    isMilestone: z.boolean(),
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
  const { today } = await getToday();
  const result = await updateTask(user, taskId, change, { today });
  if (!result.ok) return fail(result.error);
  if (!result.value.changed) return { ok: "No changes." };
  refresh();
  return { ok: await savedMessage(taskId, change, result.value.next) };
}

/** "Saved", plus what the person should know: the task still waits for another one, or a repeating task made its successor. */
async function savedMessage(taskId: string, change: TaskChange, next?: string | null): Promise<string> {
  const notes: string[] = [];
  if (next) notes.push(`The next one in the series is ${next}.`);
  if (change.statusId) {
    const blockers = await openBlockers(taskId);
    if (blockers.length > 0) {
      const refs = blockers.map((b) => `${b.projectKey}-${b.number}`).join(", ");
      notes.push(`Heads up: this task waits for ${refs}, which ${blockers.length === 1 ? "is" : "are"} still open.`);
    }
  }
  return ["Saved.", ...notes].join(" ");
}

/** Board drag and drop: a new status, a new place in the column, or both. */
export async function moveTaskAction(taskId: string, statusId: string, position: number): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!Number.isFinite(position) || Math.abs(position) > 1e12) return fail("That position is not valid.");
  if (!zId.safeParse(statusId).success) return fail("That status no longer exists in this project.");
  const { today } = await getToday();
  const result = await updateTask(user, taskId, { statusId, position }, { today });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: (await savedMessage(taskId, { statusId }, result.value.next)).replace("Saved.", "Moved.") };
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
  const { today } = await getToday();
  const result = await updateTask(user, taskId, { statusId: status.id }, { today });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: await savedMessage(taskId, { statusId: status.id }, result.value.next) };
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
  const result = await addComment(user, taskId, parsed.data);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Comment added." };
}
