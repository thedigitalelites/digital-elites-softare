/**
 * Weekly timesheets. A person submits a week, someone who manages the team's
 * time approves it or sends it back. A submitted or approved week is locked:
 * its time cannot be added to, changed or deleted until it is taken or sent back.
 */
import { addDays } from "./format";

export const SHEET_STATUSES = ["submitted", "approved", "rejected"] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];

export const SHEET_LABEL: Record<SheetStatus | "open", string> = {
  open: "Not submitted",
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Sent back",
};

export const isSheetStatus = (value: string): value is SheetStatus => (SHEET_STATUSES as readonly string[]).includes(value);

/** Whether time in a week with this status is closed to changes. */
export const sheetLocked = (status: string | null | undefined): boolean => status === "submitted" || status === "approved";

/** Why a week cannot be submitted yet, or null when it can. */
export function submitProblem(input: { weekStart: string; today: string; status: string | null; timerRunning: boolean }): string | null {
  if (input.weekStart > input.today) return "A week that has not started cannot be submitted.";
  if (input.status === "submitted") return "This week is already waiting for approval.";
  if (input.status === "approved") return "This week is already approved.";
  if (input.timerRunning) return "Stop your timer first, so its time is counted.";
  return null;
}

/** What a locked week says when someone tries to change its time. */
export function lockedReason(status: string, weekStart: string, format: (iso: string) => string): string {
  const week = `the week of ${format(weekStart)} to ${format(addDays(weekStart, 6))}`;
  return status === "approved"
    ? `The timesheet for ${week} is approved, so its time cannot change. Ask whoever approved it to send it back.`
    : `The timesheet for ${week} is waiting for approval. Take it back to change its time.`;
}
