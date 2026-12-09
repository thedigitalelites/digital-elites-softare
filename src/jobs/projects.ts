/**
 * The worker's part in Projects: making the next task of a repeating series
 * when its day comes, reminding people of a timer left running, and telling a
 * project's lead when its hours budget is nearly or fully used.
 */
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { projects, tasks, timeEntries, workspace } from "@/db/schema";
import { formatMinutes, todayInZone } from "@/lib/format";
import { notify } from "@/lib/notify";
import { spawnDueRecurring } from "@/lib/ops/tasks";
import { activeUserIdsWhere } from "@/lib/role-data";
import { can } from "@/lib/access";

const IDLE_HOURS = Math.max(1, Number(process.env.TIMER_REMINDER_HOURS ?? 4));

/** Makes the tasks of repeating series that are due to appear today (in the workspace's time zone). */
export async function runRecurring(now: Date = new Date()): Promise<{ made: number }> {
  const [ws] = await db.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws) return { made: 0 };
  return { made: await spawnDueRecurring(todayInZone(ws.timezone, now)) };
}

/** One reminder per timer once it has run for four hours: people forget to stop them. */
export async function remindIdleTimers(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - IDLE_HOURS * 3_600_000);
  const rows = await db
    .update(timeEntries)
    .set({ idleRemindedAt: now })
    .where(and(isNull(timeEntries.endedAt), isNull(timeEntries.idleRemindedAt), lt(timeEntries.startedAt, cutoff)))
    .returning({ userId: timeEntries.userId, taskId: timeEntries.taskId, projectId: timeEntries.projectId });
  for (const row of rows) {
    const [task] = row.taskId ? await db.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, row.taskId)).limit(1) : [];
    await notify({
      userIds: [row.userId],
      actorId: null,
      event: "timer_running",
      module: "projects",
      title: `Your timer has been running for ${IDLE_HOURS} hours${task ? ` on ${task.title}` : ""}. Still working?`,
      link: row.taskId ? `/projects/${row.projectId}?task=${row.taskId}` : "/timesheet",
    });
  }
  return rows.length;
}

/** Tells the project lead (or, without one, the people who run delivery) when 80% and then all of the hours are used. */
export async function sendBudgetAlerts(): Promise<number> {
  const tracked = sql<number>`coalesce((select sum(te.minutes) from time_entries te where te.project_id = "projects"."id"), 0)::int`;
  const rows = await db
    .select({ id: projects.id, name: projects.name, leadId: projects.leadId, budgetMinutes: projects.budgetMinutes, level: projects.budgetAlertLevel, tracked })
    .from(projects)
    .where(and(isNotNull(projects.budgetMinutes), isNull(projects.archivedAt), lt(projects.budgetAlertLevel, 100)));
  let sent = 0;
  for (const row of rows) {
    const budget = row.budgetMinutes ?? 0;
    if (budget <= 0) continue;
    const level = row.tracked >= budget ? 100 : row.tracked >= budget * 0.8 ? 80 : 0;
    if (level <= row.level) continue;
    // The claim and the message go together, so two workers cannot both send it.
    const claimed = await db.update(projects).set({ budgetAlertLevel: level }).where(and(eq(projects.id, row.id), lt(projects.budgetAlertLevel, level))).returning({ id: projects.id });
    if (claimed.length === 0) continue;
    const userIds = row.leadId ? [row.leadId] : await activeUserIdsWhere((who) => can(who, "projects", "delete"));
    await notify({
      userIds,
      actorId: null,
      event: "budget_alert",
      module: "projects",
      title:
        level === 100
          ? `${row.name} has used all of its hours: ${formatMinutes(row.tracked)} of ${formatMinutes(budget)}`
          : `${row.name} has used 80% of its hours: ${formatMinutes(row.tracked)} of ${formatMinutes(budget)}`,
      link: `/projects/${row.id}`,
    });
    sent += 1;
  }
  return sent;
}

export async function runTimeAlerts(now: Date = new Date()): Promise<{ timers: number; budgets: number }> {
  return { timers: await remindIdleTimers(now), budgets: await sendBudgetAlerts() };
}
