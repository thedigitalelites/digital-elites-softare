"use server";

import { and, eq, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db, type Tx } from "@/db/client";
import { projects, tasks, timeEntries } from "@/db/schema";
import { canEditTimeEntry } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, formValues, zCheckbox, zId, zOptionalId, zText, type FormState } from "@/lib/forms";
import { formatMinutes, isIsoDate, parseDuration } from "@/lib/format";
import { timeLockedReason } from "@/lib/timesheet-data";
import { getToday } from "@/lib/workspace";

const MAX_TIMER_MINUTES = 24 * 60;

/** Resolves where time is being logged: a task (and its project) or a project alone. */
async function resolveTarget(taskId: string | null, projectId: string | null) {
  if (taskId) {
    const [row] = await db
      .select({ taskId: tasks.id, projectId: tasks.projectId, archivedAt: projects.archivedAt })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(eq(tasks.id, taskId))
      .limit(1);
    return row ?? null;
  }
  if (projectId) {
    const [row] = await db
      .select({ projectId: projects.id, archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    return row ? { taskId: null, ...row } : null;
  }
  return null;
}

/** Closes the user's running timer, if any, and returns the minutes it recorded. */
async function stopRunning(userId: string, tx: Tx): Promise<number | null> {
  const [running] = await tx
    .select()
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)))
    .limit(1);
  if (!running) return null;
  const now = new Date();
  const elapsed = Math.round((now.getTime() - running.startedAt.getTime()) / 60_000);
  // A timer left on overnight is capped at one day, and never records less than a minute.
  const minutes = Math.min(MAX_TIMER_MINUTES, Math.max(1, elapsed));
  await tx.update(timeEntries).set({ endedAt: now, minutes }).where(eq(timeEntries.id, running.id));
  return minutes;
}

export async function startTimerAction(target: { taskId?: string; projectId?: string }): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = z.object({ taskId: zId.optional(), projectId: zId.optional() }).safeParse(target);
  if (!parsed.success) return fail("That task could not be found.");
  const found = await resolveTarget(parsed.data.taskId ?? null, parsed.data.projectId ?? null);
  if (!found) return fail("That task could not be found.");
  if (found.archivedAt) return fail("This project is archived, so time cannot be tracked on it.");
  const { today, weekStartsOn } = await getToday();
  // A week that is submitted or approved takes no new time.
  const locked = await timeLockedReason(user.id, today, weekStartsOn, today);
  if (locked) return fail(locked);

  await db.transaction(async (tx) => {
    await stopRunning(user.id, tx);
    await tx.insert(timeEntries).values({
      userId: user.id,
      projectId: found.projectId,
      taskId: found.taskId,
      workDate: today,
      startedAt: new Date(),
    });
  });
  refresh();
  return { ok: "Timer started." };
}

export async function stopTimerAction(): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const minutes = await db.transaction((tx) => stopRunning(user.id, tx));
  refresh();
  if (minutes === null) return { ok: "No timer was running." };
  return { ok: `Logged ${formatMinutes(minutes)}.` };
}

const logSchema = z.object({
  taskId: zOptionalId.optional(),
  projectId: zOptionalId.optional(),
  duration: z.string(),
  workDate: z.string().refine(isIsoDate, "Choose the day the work was done."),
  note: zText(500),
  billable: zCheckbox,
});

/** Adds a finished time entry by hand. */
export async function logTimeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const parsed = logSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { duration, workDate, note, billable } = parsed.data;
  const minutes = parseDuration(duration);
  if (minutes === null) return fail("Write the time like 1h 30m, 45m or 1.5.");
  const { today, weekStartsOn } = await getToday();
  if (workDate > today) return fail("Time cannot be logged for a future day.");
  const locked = await timeLockedReason(user.id, workDate, weekStartsOn, today);
  if (locked) return fail(locked);

  const found = await resolveTarget(parsed.data.taskId ?? null, parsed.data.projectId ?? null);
  if (!found) return fail("Choose a project to log the time against.");
  if (found.archivedAt) return fail("This project is archived, so time cannot be logged on it.");

  const now = new Date();
  const [entry] = await db
    .insert(timeEntries)
    .values({
      userId: user.id,
      projectId: found.projectId,
      taskId: found.taskId,
      workDate,
      startedAt: now,
      endedAt: now,
      minutes,
      billable,
      note,
    })
    .returning({ id: timeEntries.id });
  await audit({
    actorId: user.id,
    action: "time.log",
    entityType: "time_entry",
    entityId: entry.id,
    summary: `logged ${formatMinutes(minutes)}`,
  });
  refresh();
  return { ok: `Logged ${formatMinutes(minutes)}.` };
}

export async function deleteTimeEntryAction(entryId: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!zId.safeParse(entryId).success) return fail("That entry could not be found.");
  const [entry] = await db.select().from(timeEntries).where(eq(timeEntries.id, entryId)).limit(1);
  if (!entry) return fail("That entry no longer exists.");
  if (!canEditTimeEntry(user, entry)) return fail("You can only delete your own time.");
  // Time on an invoice, even a draft one, is what the client is being charged for.
  if (entry.invoiceId) return fail("This time is on an invoice, so it cannot be deleted. Void or delete the invoice first.");
  {
    const { today, weekStartsOn } = await getToday();
    const locked = await timeLockedReason(entry.userId, entry.workDate, weekStartsOn, today);
    if (locked) return fail(locked);
  }
  await db.delete(timeEntries).where(eq(timeEntries.id, entryId));
  await audit({
    actorId: user.id,
    action: "time.delete",
    entityType: "time_entry",
    entityId: entryId,
    summary: `deleted a time entry of ${formatMinutes(entry.minutes)}`,
    meta: { ownerId: entry.userId, workDate: entry.workDate },
  });
  refresh();
  return { ok: "Entry deleted." };
}
