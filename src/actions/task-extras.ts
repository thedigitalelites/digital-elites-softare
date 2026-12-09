"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, zId, zName, zText, type FormState } from "@/lib/forms";
import { isIsoDate } from "@/lib/format";
import {
  addChecklistItem,
  addDependency,
  addTaskLink,
  deleteChecklistItem,
  isLinkType,
  removeDependency,
  removeTaskLink,
  reviewTask,
  setProjectQa,
  setTaskArchived,
  setTaskTags,
  setWatching,
  updateChecklistItem,
} from "@/lib/ops/task-extras";
import { loadTask, updateTask } from "@/lib/ops/tasks";
import { describeRecurrence, readRecurrence } from "@/lib/recurrence";
import { getToday } from "@/lib/workspace";

const bad = "That item could not be found.";
const idOk = (value: unknown): value is string => zId.safeParse(value).success;

// Checklist ------------------------------------------------------------------

export async function addChecklistItemAction(taskId: string, title: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = zName("Checklist line", 300).safeParse(title);
  if (!idOk(taskId)) return fail(bad);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await addChecklistItem(user, taskId, parsed.data);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Added." };
}

const lineSchema = z
  .object({
    title: zName("Checklist line", 300),
    done: z.boolean(),
    assigneeId: zId.nullable(),
    dueDate: z
      .string()
      .nullable()
      .refine((v) => v === null || isIsoDate(v), "Enter a valid date."),
  })
  .partial()
  .strict();

export async function updateChecklistItemAction(itemId: string, change: z.input<typeof lineSchema>, taskId?: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(itemId)) return fail(bad);
  const parsed = lineSchema.safeParse(change);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  // The reviewer, and the people who manage settings, tick the QA checklist.
  let mayTickQa = can(user, "settings", "edit");
  if (!mayTickQa && taskId && idOk(taskId)) mayTickQa = (await loadTask(taskId))?.task.reviewerId === user.id;
  const result = await updateChecklistItem(user, itemId, parsed.data, { mayTickQa });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Saved." };
}

export async function deleteChecklistItemAction(itemId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(itemId)) return fail(bad);
  const result = await deleteChecklistItem(user, itemId);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Removed." };
}

// Dependencies ---------------------------------------------------------------

export async function addDependencyAction(taskId: string, blockerId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId) || !idOk(blockerId)) return fail("Choose the task this one waits for.");
  const result = await addDependency(user, taskId, blockerId);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: result.value.open ? `Now waits for ${result.value.blockerRef}, which is still open.` : `Now waits for ${result.value.blockerRef}, which is already done.` };
}

export async function removeDependencyAction(taskId: string, blockerId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId) || !idOk(blockerId)) return fail(bad);
  const result = await removeDependency(user, taskId, blockerId);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Removed." };
}

// Watchers, tags, links --------------------------------------------------------

export async function setWatchingAction(taskId: string, userId: string, watching: boolean): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId) || !idOk(userId)) return fail(bad);
  const result = await setWatching(user, taskId, userId, watching);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: watching ? "Watching." : "No longer watching." };
}

export async function setTagsAction(taskId: string, names: string[]): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.array(z.string().trim().min(1).max(40)).max(20).safeParse(names);
  if (!idOk(taskId)) return fail(bad);
  if (!parsed.success) return fail("A tag is up to 40 characters, and a task holds up to 20 tags.");
  const result = await setTaskTags(user, taskId, parsed.data);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Tags saved." };
}

export async function addTaskLinkAction(taskId: string, type: string, entityId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId) || !idOk(entityId) || !isLinkType(type)) return fail("Choose what to link the task to.");
  // A person can only link records they are allowed to open.
  const area = type === "deal" ? "deals" : type === "client" ? "clients" : "invoices";
  if (!can(user, area)) return fail("You do not have access to those records.");
  const result = await addTaskLink(user, taskId, type, entityId);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Linked." };
}

export async function removeTaskLinkAction(linkId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(linkId)) return fail(bad);
  const result = await removeTaskLink(user, linkId);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: "Removed." };
}

// Archive --------------------------------------------------------------------

export async function setTaskArchivedAction(taskId: string, archived: boolean): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId)) return fail(bad);
  const result = await setTaskArchived(user, taskId, archived);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: archived ? `${result.value.ref} archived. Restore it from the project's settings.` : `${result.value.ref} restored.` };
}

// Repeat ---------------------------------------------------------------------

export type RepeatInput = { every: string; interval: string; weekdays: string[]; dayOfMonth: string; nth: string; weekday: string; mode: string };

export async function setRecurrenceAction(taskId: string, input: RepeatInput): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId)) return fail(bad);
  const read = readRecurrence(input);
  if ("error" in read) return fail(read.error);
  const { today } = await getToday();
  const result = await updateTask(user, taskId, { recurrence: read.rule }, { today });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: read.rule ? `Repeats: ${describeRecurrence(read.rule).toLowerCase()}.` : "No longer repeats." };
}

// QA -------------------------------------------------------------------------

export async function setProjectQaAction(projectId: string, required: boolean): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  if (!idOk(projectId)) return fail(bad);
  const result = await setProjectQa(user, projectId, required);
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: required ? "QA is on. The statuses Ready for QA, Changes needed and Approved are in place." : "QA is off. The QA statuses stay as ordinary statuses." };
}

const reviewSchema = z.object({
  result: z.enum(["approved", "changes_needed"]),
  comment: zText(2000),
  reason: zText(1000),
});

export async function reviewTaskAction(taskId: string, input: z.input<typeof reviewSchema>): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!idOk(taskId)) return fail(bad);
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { today } = await getToday();
  const result = await reviewTask(user, taskId, parsed.data, { mayOverride: can(user, "settings", "edit"), today });
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: `${result.value.ref} moved to ${result.value.status}.` };
}
