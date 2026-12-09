/**
 * The daily reminders: tasks due tomorrow, tasks that became overdue, and
 * invoices that passed their due date. Each runs once per calendar day in the
 * workspace's time zone.
 */
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { invoices, projects, taskAssignees, tasks, users, workspace } from "@/db/schema";
import { can } from "@/lib/access";
import { documentNumber } from "@/lib/finance";
import { addDays, todayInZone } from "@/lib/format";
import { localClock } from "@/lib/notifications";
import { notify } from "@/lib/notify";
import { activeUserIdsWhere } from "@/lib/role-data";
import { taskHref } from "@/lib/urls";
import { oncePer } from "./once";

async function workspaceToday(now: Date): Promise<{ today: string; minutes: number; invoicePrefix: string } | null> {
  const [ws] = await db.select({ timezone: workspace.timezone, invoicePrefix: workspace.invoicePrefix }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  return ws ? { today: todayInZone(ws.timezone, now), minutes: localClock(now, ws.timezone).minutes, invoicePrefix: ws.invoicePrefix } : null;
}

const REMINDER_HOUR = Math.min(23, Math.max(0, Number(process.env.REMINDER_HOUR ?? 7)));

/**
 * Raises the day's reminders once, from the reminder hour in the workspace's
 * time zone (07:00 unless REMINDER_HOUR says otherwise), so they arrive at the
 * start of the working day. `force` skips the wait, for running the job by hand.
 */
export async function runDailyReminders(now: Date = new Date(), options: { force?: boolean } = {}): Promise<{ ran: boolean; detail: string }> {
  const ws = await workspaceToday(now);
  if (!ws) return { ran: false, detail: "no workspace yet" };
  const { today } = ws;
  if (!options.force && ws.minutes < REMINDER_HOUR * 60) return { ran: false, detail: "before the reminder hour" };
  return oncePer("daily-reminders", today, async (tx) => {
    const open = (due: string) =>
      tx
        .select({ taskId: tasks.id, number: tasks.number, title: tasks.title, projectId: projects.id, key: projects.key, userId: taskAssignees.userId })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
        .innerJoin(users, eq(users.id, taskAssignees.userId))
        .where(and(eq(tasks.dueDate, due), isNull(tasks.completedAt), isNull(tasks.archivedAt), isNull(projects.archivedAt), eq(users.isActive, true)));
    const tomorrow = await open(addDays(today, 1));
    const justOverdue = await open(addDays(today, -1));
    for (const t of tomorrow) {
      await notify({ userIds: [t.userId], actorId: null, event: "due_tomorrow", module: "projects", title: `Due tomorrow: ${t.key}-${t.number} ${t.title}`, link: taskHref(t.projectId, t.taskId) }, tx);
    }
    for (const t of justOverdue) {
      await notify({ userIds: [t.userId], actorId: null, event: "overdue", module: "projects", title: `Overdue since yesterday: ${t.key}-${t.number} ${t.title}`, link: taskHref(t.projectId, t.taskId) }, tx);
    }

    // Invoices whose due date was yesterday and that are still owed.
    const late = await tx
      .select({ id: invoices.id, number: invoices.number, createdBy: invoices.createdBy })
      .from(invoices)
      .where(and(eq(invoices.status, "sent"), eq(invoices.dueDate, addDays(today, -1)), lt(invoices.amountPaid, sql`${invoices.total}`)));
    if (late.length > 0) {
      const billers = await activeUserIdsWhere((role) => can(role, "invoices", "edit"), tx);
      for (const inv of late) {
        // The person who raised it, or everyone who works on invoices when that person is gone.
        const to = inv.createdBy && billers.includes(inv.createdBy) ? [inv.createdBy] : billers;
        await notify({ userIds: to, actorId: null, event: "invoice_overdue", module: "finance", title: `Invoice ${documentNumber(ws.invoicePrefix, inv.number ?? 0)} is now overdue`, link: `/finance/invoices/${inv.id}` }, tx);
      }
    }
    return `${tomorrow.length} due tomorrow, ${justOverdue.length} overdue, ${late.length} invoices overdue`;
  });
}
