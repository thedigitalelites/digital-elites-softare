"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/db/client";
import { timeEntries, timesheets, users } from "@/db/schema";
import { can } from "@/lib/access";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, zId, type FormState } from "@/lib/forms";
import { addDays, formatDate, formatMinutes, isIsoDate, startOfWeek } from "@/lib/format";
import { notify } from "@/lib/notify";
import { activeUserIdsWhere } from "@/lib/role-data";
import { approvesTimesheets, getSheet } from "@/lib/timesheet-data";
import { submitProblem } from "@/lib/timesheets";
import { getToday } from "@/lib/workspace";

const weekText = (weekStart: string, today: string) => `${formatDate(weekStart, today)} to ${formatDate(addDays(weekStart, 6), today)}`;

/** Sends the person's own week for approval and closes its time to changes. */
export async function submitTimesheetAction(weekStart: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  const { today, weekStartsOn } = await getToday();
  if (!isIsoDate(weekStart) || startOfWeek(weekStart, weekStartsOn) !== weekStart) return fail("That week could not be found.");

  const outcome = await db.transaction(async (tx) => {
    const sheet = await getSheet(user.id, weekStart, tx);
    const [running] = await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, user.id), isNull(timeEntries.endedAt), sql`${timeEntries.workDate} between ${weekStart}::date and ${addDays(weekStart, 6)}::date`))
      .limit(1);
    const problem = submitProblem({ weekStart, today, status: sheet?.status ?? null, timerRunning: Boolean(running) });
    if (problem) return { error: problem };
    const [{ total }] = await tx
      .select({ total: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
      .from(timeEntries)
      .where(and(eq(timeEntries.userId, user.id), sql`${timeEntries.workDate} between ${weekStart}::date and ${addDays(weekStart, 6)}::date`));
    const values = { status: "submitted", minutes: total, submittedAt: new Date(), decidedBy: null, decidedAt: null, note: "" };
    const [saved] = sheet
      ? await tx.update(timesheets).set(values).where(eq(timesheets.id, sheet.id)).returning({ id: timesheets.id })
      : await tx.insert(timesheets).values({ userId: user.id, weekStart, ...values }).returning({ id: timesheets.id });
    await audit(
      { actorId: user.id, action: "timesheet.submit", entityType: "timesheet", entityId: saved.id, summary: `submitted the timesheet for ${weekText(weekStart, today)}, ${formatMinutes(total)}` },
      tx,
    );
    const approvers = await activeUserIdsWhere((role) => can(role, "projects", "delete"), tx);
    await notify(
      {
        userIds: approvers,
        actorId: user.id,
        event: "approval_needed",
        module: "projects",
        title: `${user.name} submitted a timesheet for ${weekText(weekStart, today)}: ${formatMinutes(total)}`,
        link: `/timesheet?week=${weekStart}&user=${user.id}`,
      },
      tx,
    );
    return { total };
  });
  if ("error" in outcome) return fail(outcome.error ?? "That week could not be submitted.");
  refresh();
  return { ok: `Submitted ${formatMinutes(outcome.total)} for approval. This week's time is now closed to changes.` };
}

/** Takes back a week that is still waiting, so its time can be changed. */
export async function withdrawTimesheetAction(weekStart: string): Promise<FormState> {
  const user = await requireCan("projects", "edit");
  if (!isIsoDate(weekStart)) return fail("That week could not be found.");
  const { today } = await getToday();
  const sheet = await getSheet(user.id, weekStart);
  if (!sheet || sheet.status !== "submitted") return fail(sheet?.status === "approved" ? "This week is already approved. Ask whoever approved it to send it back." : "This week is not waiting for approval.");
  await db.transaction(async (tx) => {
    await tx.delete(timesheets).where(and(eq(timesheets.id, sheet.id), eq(timesheets.status, "submitted")));
    await audit({ actorId: user.id, action: "timesheet.withdraw", entityType: "timesheet", entityId: sheet.id, summary: `took back the timesheet for ${weekText(weekStart, today)}` }, tx);
  });
  refresh();
  return { ok: "Taken back. You can change this week's time and submit it again." };
}

const decisionSchema = z.object({
  sheetId: zId,
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(500, "Keep the note under 500 characters."),
});

/** Approves a submitted week, or sends a submitted or approved week back with a reason. */
export async function decideTimesheetAction(sheetId: string, decision: "approved" | "rejected", note: string): Promise<FormState> {
  const user = await requireCan("projects", "delete");
  if (!approvesTimesheets(user)) return fail("Your role cannot approve timesheets.");
  const parsed = decisionSchema.safeParse({ sheetId, decision, note });
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "That timesheet could not be found.");
  if (parsed.data.decision === "rejected" && parsed.data.note === "") return fail("Say what needs changing, so the person knows what to fix.");
  const { today } = await getToday();

  const outcome = await db.transaction(async (tx) => {
    const [sheet] = await tx.select().from(timesheets).where(eq(timesheets.id, parsed.data.sheetId)).for("update").limit(1);
    if (!sheet) return { error: "That timesheet no longer exists." };
    if (sheet.userId === user.id) return { error: "You cannot decide your own timesheet. Someone else who manages the team's time has to." };
    if (parsed.data.decision === "approved" && sheet.status !== "submitted") return { error: sheet.status === "approved" ? "This week is already approved." : "This week is not waiting for approval." };
    if (parsed.data.decision === "rejected" && sheet.status === "rejected") return { error: "This week was already sent back." };
    await tx.update(timesheets).set({ status: parsed.data.decision, decidedBy: user.id, decidedAt: new Date(), note: parsed.data.note }).where(eq(timesheets.id, sheet.id));
    const [person] = await tx.select({ name: users.name }).from(users).where(eq(users.id, sheet.userId)).limit(1);
    const verb = parsed.data.decision === "approved" ? "approved" : "sent back";
    await audit(
      {
        actorId: user.id,
        action: `timesheet.${parsed.data.decision === "approved" ? "approve" : "send_back"}`,
        entityType: "timesheet",
        entityId: sheet.id,
        summary: `${verb} ${person?.name ?? "someone"}'s timesheet for ${weekText(sheet.weekStart, today)}`,
        meta: parsed.data.note ? { note: parsed.data.note } : undefined,
      },
      tx,
    );
    await notify(
      {
        userIds: [sheet.userId],
        actorId: user.id,
        event: "approval_decided",
        module: "projects",
        title: `Your timesheet for ${weekText(sheet.weekStart, today)} was ${verb}${parsed.data.note ? `: ${parsed.data.note}` : ""}`,
        link: `/timesheet?week=${sheet.weekStart}`,
      },
      tx,
    );
    return { verb, name: person?.name ?? "The person" };
  });
  if ("error" in outcome) return fail(outcome.error ?? "That timesheet could not be decided.");
  refresh();
  return { ok: outcome.verb === "approved" ? `Approved. ${outcome.name} has been told.` : `Sent back. ${outcome.name} has been told and can change the week's time.` };
}
