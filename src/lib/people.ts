/**
 * People rules that do not touch the database: working-day counting for
 * leave, balances, who may decide a request, tenure and attendance time.
 * Leave is counted in half days throughout, so 2.5 days is 5.
 */
import type { ChecklistKind, EmploymentType, LeaveStatus, PayPeriod, Role } from "@/db/schema";
import { can } from "./access";
import type { Permissions } from "./permissions";
import { addDays } from "./format";

export const EMPLOYMENT_TYPES: EmploymentType[] = ["full_time", "part_time", "contractor", "intern"];
export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = {
  full_time: "Full time",
  part_time: "Part time",
  contractor: "Contractor",
  intern: "Intern",
};

export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const CHECKLIST_KINDS: ChecklistKind[] = ["onboarding", "offboarding", "other"];
export const CHECKLIST_KIND_LABEL: Record<ChecklistKind, string> = {
  onboarding: "Onboarding",
  offboarding: "Offboarding",
  other: "Other",
};

export const PAY_PERIODS: PayPeriod[] = ["month", "year", "hour"];
export const PAY_PERIOD_LABEL: Record<PayPeriod, string> = { hour: "per hour", month: "per month", year: "per year" };

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** 0 is Sunday, 6 is Saturday. */
export function weekdayOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

const MAX_LEAVE_DAYS = 366;

/**
 * Working time between two dates, in half days. Weekend days and public
 * holidays do not count. A half-day request is a single date and counts as
 * one half day, or nothing if that date is not a working day.
 */
export function workingHalfDays(
  start: string,
  end: string,
  opts: { halfDay?: boolean; weekendDays: number[]; holidays: Iterable<string> },
): number {
  if (end < start) return 0;
  const off = new Set(opts.holidays);
  const works = (day: string) => !opts.weekendDays.includes(weekdayOf(day)) && !off.has(day);
  if (opts.halfDay) return start === end && works(start) ? 1 : 0;
  let count = 0;
  let day = start;
  for (let i = 0; i < MAX_LEAVE_DAYS && day <= end; i++) {
    if (works(day)) count += 2;
    day = addDays(day, 1);
  }
  return count;
}

/** 1 gives "half a day", 2 gives "1 day", 5 gives "2.5 days". */
export function halfDaysText(halfDays: number): string {
  if (halfDays === 1) return "half a day";
  if (halfDays === 2) return "1 day";
  return `${halfDays / 2} days`;
}

/** Reads a yearly allowance typed in days ("20", "12.5") as half days. Zero means no fixed allowance. */
export function parseAllowance(input: string): number | null {
  const cleaned = input.trim();
  if (cleaned === "") return 0;
  if (!/^\d{1,3}(\.[05])?$/.test(cleaned)) return null;
  const halfDays = Math.round(Number(cleaned) * 2);
  return halfDays <= 732 ? halfDays : null;
}

export const allowanceText = (halfDays: number) => String(halfDays / 2);

/**
 * What is left of a yearly allowance. `remaining` counts approved leave only;
 * `ifPendingApproved` also takes off what is waiting. Both are null for a
 * leave type with no fixed allowance.
 */
export function leaveBalance(allowance: number, approved: number, pending: number) {
  if (allowance === 0) return { remaining: null, ifPendingApproved: null };
  return { remaining: allowance - approved, ifPendingApproved: allowance - approved - pending };
}

/**
 * The year a leave screen shows. Only last year, this year and next year can be asked for;
 * anything else falls back to this year.
 */
export function pickYear(param: string | null | undefined, thisYear: number): number {
  const asked = /^\d{4}$/.test(param ?? "") ? Number(param) : thisYear;
  return Math.abs(asked - thisYear) <= 1 ? asked : thisYear;
}

export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

type Decider = { id: string; role: Role; permissions?: Permissions | null };

/**
 * A request is decided by the person's manager or by someone whose role may
 * approve leave. Nobody decides their own, except the owner, who has nobody above them.
 */
export function canDecideLeave(actor: Decider, request: { userId: string }, managerId: string | null): boolean {
  if (actor.role === "client") return false;
  if (request.userId === actor.id) return actor.role === "owner";
  return can(actor, "leave", "approve") || managerId === actor.id;
}

/** "3 years, 2 months", "5 months", "Less than a month". Null before the start date or when it is unknown. */
export function tenureText(startDate: string | null, today: string): string | null {
  if (!startDate || startDate > today) return null;
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let months = (ty - sy) * 12 + (tm - sm) - (td < sd ? 1 : 0);
  const years = Math.floor(months / 12);
  months -= years * 12;
  const parts = [
    years > 0 ? `${years} ${years === 1 ? "year" : "years"}` : "",
    months > 0 ? `${months} ${months === 1 ? "month" : "months"}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Less than a month";
}

/** Minutes between check-in and check-out. An open check-in counts up to `now`. */
export function workedMinutes(checkIn: Date, checkOut: Date | null, now: Date): number {
  return Math.max(0, Math.round(((checkOut ?? now).getTime() - checkIn.getTime()) / 60_000));
}

/** One checklist label per line, trimmed, with blanks and repeats removed. */
export function parseChecklistItems(input: string): string[] {
  const seen = new Set<string>();
  for (const line of input.split("\n")) {
    const label = line.trim().slice(0, 200);
    if (label) seen.add(label);
  }
  return [...seen].slice(0, 60);
}
