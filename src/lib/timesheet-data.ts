/** Reads for weekly timesheet submission and approval. */
import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { timesheets, users } from "@/db/schema";
import { can } from "./access";
import type { SessionUser } from "./auth";
import { formatDate, startOfWeek } from "./format";
import { lockedReason, sheetLocked } from "./timesheets";

/** Approving timesheets goes with seeing and correcting other people's time: deleting in Projects. */
export const approvesTimesheets = (user: SessionUser): boolean => can(user, "projects", "delete");

export async function getSheet(userId: string, weekStart: string, runner: Tx | typeof db = db) {
  const [row] = await runner
    .select()
    .from(timesheets)
    .where(and(eq(timesheets.userId, userId), eq(timesheets.weekStart, weekStart)))
    .limit(1);
  return row ?? null;
}

/** A week's sheet as the timesheet page shows it, with the name of whoever decided it. */
export async function getSheetView(userId: string, weekStart: string) {
  const [row] = await db
    .select({ id: timesheets.id, status: timesheets.status, note: timesheets.note, decidedByName: users.name })
    .from(timesheets)
    .leftJoin(users, eq(timesheets.decidedBy, users.id))
    .where(and(eq(timesheets.userId, userId), eq(timesheets.weekStart, weekStart)))
    .limit(1);
  return row ?? null;
}

/**
 * Why this person's time on a day cannot change, or null when it can. A
 * submitted or approved week is closed to everyone, the approver included.
 */
export async function timeLockedReason(userId: string, workDate: string, weekStartsOn: number, today: string, runner: Tx | typeof db = db): Promise<string | null> {
  const weekStart = startOfWeek(workDate, weekStartsOn);
  const sheet = await getSheet(userId, weekStart, runner);
  if (!sheet || !sheetLocked(sheet.status)) return null;
  return lockedReason(sheet.status, weekStart, (iso) => formatDate(iso, today));
}

/** Submitted timesheets waiting for a decision, oldest first. Never the approver's own. */
export async function listSheetsToApprove(user: SessionUser) {
  if (!approvesTimesheets(user)) return [];
  const rows = await db
    .select({ id: timesheets.id, userId: timesheets.userId, name: users.name, weekStart: timesheets.weekStart, minutes: timesheets.minutes, submittedAt: timesheets.submittedAt })
    .from(timesheets)
    .innerJoin(users, eq(timesheets.userId, users.id))
    .where(inArray(timesheets.status, ["submitted"]))
    .orderBy(asc(timesheets.weekStart), asc(users.name))
    .limit(200);
  return rows.filter((row) => row.userId !== user.id);
}
