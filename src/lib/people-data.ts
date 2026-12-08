/**
 * Read side of the Employee module. What a reader gets depends on who they
 * are to the person in question: everyone on the team sees the directory;
 * the person themselves and people with People access see private details,
 * leave, attendance and pay; only People access sees HR notes; a manager
 * sees their reports' leave.
 */
import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import {
  attendance,
  checklistItems,
  checklistTemplates,
  checklists,
  compensation,
  employees,
  holidays,
  leaveRequests,
  leaveTypes,
  users,
} from "@/db/schema";
import { assertCan, can, isStaff } from "./access";
import type { SessionUser } from "./auth";
import { addDays } from "./format";
import { leaveBalance } from "./people";

const staffRoles = ["owner", "admin", "member"] as const;

// Directory and profiles -----------------------------------------------------

/** Everyone on the team with their role in the business. Open to all staff; holds nothing private. */
export async function listDirectory(user: SessionUser, opts: { includeInactive?: boolean } = {}) {
  if (!isStaff(user.role)) return [];
  const manager = alias(users, "manager");
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      jobTitle: employees.jobTitle,
      department: employees.department,
      employmentType: employees.employmentType,
      phone: employees.phone,
      managerId: employees.managerId,
      managerName: manager.name,
      startDate: employees.startDate,
    })
    .from(users)
    .leftJoin(employees, eq(employees.userId, users.id))
    .leftJoin(manager, eq(employees.managerId, manager.id))
    .where(and(inArray(users.role, staffRoles), opts.includeInactive ? undefined : eq(users.isActive, true)))
    .orderBy(asc(users.name));
}

/**
 * How the reader stands to the person: themselves, their manager, and what the
 * reader's role opens for everyone (HR details, pay, leave).
 */
export type Relationship = { self: boolean; hr: boolean; manager: boolean; pay: boolean; leave: boolean };

/**
 * One person's record, cut down to what the reader may see. `private` is
 * null unless the reader is the person or has People access; `hrNotes` is
 * null unless they have People access.
 */
export async function getEmployee(user: SessionUser, id: string) {
  if (!isStaff(user.role)) return null;
  const manager = alias(users, "manager");
  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      record: employees,
      managerName: manager.name,
    })
    .from(users)
    .leftJoin(employees, eq(employees.userId, users.id))
    .leftJoin(manager, eq(employees.managerId, manager.id))
    .where(and(eq(users.id, id), inArray(users.role, staffRoles)))
    .limit(1);
  if (!row) return null;
  const r = row.record;
  const relationship: Relationship = { self: user.id === id, hr: can(user, "employees"), manager: r?.managerId === user.id, pay: can(user, "pay"), leave: can(user, "leave") };
  const mayPrivate = relationship.self || relationship.hr;
  return {
    relationship,
    person: {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      isActive: row.isActive,
      jobTitle: r?.jobTitle ?? "",
      department: r?.department ?? "",
      employmentType: r?.employmentType ?? ("full_time" as const),
      phone: r?.phone ?? "",
      managerId: r?.managerId ?? null,
      managerName: row.managerName,
    },
    private: mayPrivate
      ? {
          startDate: r?.startDate ?? null,
          endDate: r?.endDate ?? null,
          personalEmail: r?.personalEmail ?? "",
          address: r?.address ?? "",
          emergencyName: r?.emergencyName ?? "",
          emergencyPhone: r?.emergencyPhone ?? "",
        }
      : null,
    hrNotes: relationship.hr ? (r?.hrNotes ?? "") : null,
  };
}

/** Active team members, for manager and person pickers. */
export async function listStaffOptions(user: SessionUser) {
  if (!isStaff(user.role)) return [];
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(inArray(users.role, staffRoles), eq(users.isActive, true)))
    .orderBy(asc(users.name));
}

// Leave ----------------------------------------------------------------------

export async function listLeaveTypes(opts: { includeArchived?: boolean } = {}) {
  return db
    .select()
    .from(leaveTypes)
    .where(opts.includeArchived ? undefined : isNull(leaveTypes.archivedAt))
    .orderBy(asc(leaveTypes.position), asc(leaveTypes.name));
}

export async function listHolidays(from: string, to: string) {
  return db.select().from(holidays).where(and(gte(holidays.day, from), lte(holidays.day, to))).orderBy(asc(holidays.day));
}

/** Balances for one person in a calendar year. Leave belongs to the year it starts in. */
export async function getLeaveBalances(userId: string, year: number) {
  const [types, taken] = await Promise.all([
    listLeaveTypes(),
    db
      .select({
        typeId: leaveRequests.typeId,
        approved: sql<number>`coalesce(sum(${leaveRequests.halfDays}) filter (where ${leaveRequests.status} = 'approved'), 0)::int`,
        pending: sql<number>`coalesce(sum(${leaveRequests.halfDays}) filter (where ${leaveRequests.status} = 'pending'), 0)::int`,
      })
      .from(leaveRequests)
      .where(and(eq(leaveRequests.userId, userId), gte(leaveRequests.startDate, `${year}-01-01`), lte(leaveRequests.startDate, `${year}-12-31`)))
      .groupBy(leaveRequests.typeId),
  ]);
  const byType = new Map(taken.map((t) => [t.typeId, t]));
  return types.map((type) => {
    const approved = byType.get(type.id)?.approved ?? 0;
    const pending = byType.get(type.id)?.pending ?? 0;
    return { id: type.id, name: type.name, paid: type.paid, allowance: type.allowance, approved, pending, ...leaveBalance(type.allowance, approved, pending) };
  });
}

function leaveSelect() {
  const decider = alias(users, "decider");
  return {
    decider,
    columns: {
      id: leaveRequests.id,
      userId: leaveRequests.userId,
      userName: users.name,
      managerId: employees.managerId,
      typeId: leaveRequests.typeId,
      typeName: leaveTypes.name,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      halfDays: leaveRequests.halfDays,
      reason: leaveRequests.reason,
      status: leaveRequests.status,
      decisionNote: leaveRequests.decisionNote,
      deciderName: decider.name,
      createdAt: leaveRequests.createdAt,
    },
  };
}

export type LeaveRow = Awaited<ReturnType<typeof listLeave>>[number];

/**
 * "mine": the reader's own requests. "decide": pending requests the reader
 * may decide, which is their reports' for a manager and everyone's with
 * People access, never their own unless they are the owner. "all": every
 * request this year, People access only.
 */
export async function listLeave(user: SessionUser, scope: "mine" | "decide" | "all", year: number, forUserId?: string) {
  if (!isStaff(user.role)) return [];
  const hr = can(user, "leave", "approve");
  if (scope === "all") assertCan(user, "leave");
  const { decider, columns } = leaveSelect();
  const where =
    scope === "mine"
      ? eq(leaveRequests.userId, forUserId ?? user.id)
      : scope === "decide"
        ? and(
            eq(leaveRequests.status, "pending"),
            hr ? undefined : eq(employees.managerId, user.id),
            user.role === "owner" ? undefined : ne(leaveRequests.userId, user.id),
          )
        : and(gte(leaveRequests.startDate, `${year}-01-01`), lte(leaveRequests.startDate, `${year}-12-31`));
  return db
    .select(columns)
    .from(leaveRequests)
    .innerJoin(users, eq(leaveRequests.userId, users.id))
    .innerJoin(leaveTypes, eq(leaveRequests.typeId, leaveTypes.id))
    .leftJoin(employees, eq(employees.userId, leaveRequests.userId))
    .leftJoin(decider, eq(leaveRequests.decidedBy, decider.id))
    .where(where)
    .orderBy(scope === "decide" ? asc(leaveRequests.startDate) : desc(leaveRequests.startDate))
    .limit(500);
}

export async function countLeaveToDecide(user: SessionUser): Promise<number> {
  if (!isStaff(user.role)) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(leaveRequests)
    .leftJoin(employees, eq(employees.userId, leaveRequests.userId))
    .where(
      and(
        eq(leaveRequests.status, "pending"),
        can(user, "leave", "approve") ? undefined : eq(employees.managerId, user.id),
        user.role === "owner" ? undefined : ne(leaveRequests.userId, user.id),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Who is away over the coming weeks. Open to the whole team for planning, so
 * it gives names and dates only: not the kind of leave and not the reason.
 */
export async function listWhoIsOff(user: SessionUser, today: string, days = 60) {
  if (!isStaff(user.role)) return [];
  return db
    .select({ id: leaveRequests.id, userId: leaveRequests.userId, userName: users.name, startDate: leaveRequests.startDate, endDate: leaveRequests.endDate, halfDays: leaveRequests.halfDays })
    .from(leaveRequests)
    .innerJoin(users, eq(leaveRequests.userId, users.id))
    .where(and(eq(leaveRequests.status, "approved"), gte(leaveRequests.endDate, today), lte(leaveRequests.startDate, addDays(today, days))))
    .orderBy(asc(leaveRequests.startDate), asc(users.name));
}

// Attendance -----------------------------------------------------------------

export async function getOpenAttendance(userId: string) {
  const [row] = await db
    .select({ id: attendance.id, checkIn: attendance.checkIn, workDate: attendance.workDate })
    .from(attendance)
    .where(and(eq(attendance.userId, userId), isNull(attendance.checkOut)))
    .limit(1);
  return row ?? null;
}

/** One person's check-ins for a month ("YYYY-MM"). Their own, or anyone's with People access. */
export async function listAttendance(user: SessionUser, userId: string, month: string) {
  if (userId !== user.id) assertCan(user, "leave");
  return db
    .select({ id: attendance.id, workDate: attendance.workDate, checkIn: attendance.checkIn, checkOut: attendance.checkOut, edited: sql<boolean>`${attendance.editedBy} is not null` })
    .from(attendance)
    .where(and(eq(attendance.userId, userId), gte(attendance.workDate, `${month}-01`), lte(attendance.workDate, `${month}-31`)))
    .orderBy(desc(attendance.workDate), desc(attendance.checkIn));
}

/** Days present and time worked per person for a month. People access only. Open check-ins count as zero until closed. */
export async function getAttendanceSummary(user: SessionUser, month: string) {
  assertCan(user, "leave");
  return db
    .select({
      userId: users.id,
      userName: users.name,
      days: sql<number>`count(distinct ${attendance.workDate})::int`,
      minutes: sql<number>`coalesce(sum(extract(epoch from (${attendance.checkOut} - ${attendance.checkIn})) / 60) filter (where ${attendance.checkOut} is not null), 0)::int`,
      open: sql<number>`count(*) filter (where ${attendance.id} is not null and ${attendance.checkOut} is null)::int`,
    })
    .from(users)
    .leftJoin(attendance, and(eq(attendance.userId, users.id), gte(attendance.workDate, `${month}-01`), lte(attendance.workDate, `${month}-31`)))
    .where(and(inArray(users.role, staffRoles), eq(users.isActive, true)))
    .groupBy(users.id)
    .orderBy(asc(users.name));
}

// Checklists and pay ------------------------------------------------------------

export async function listChecklistTemplates(opts: { includeArchived?: boolean } = {}) {
  return db
    .select()
    .from(checklistTemplates)
    .where(opts.includeArchived ? undefined : isNull(checklistTemplates.archivedAt))
    .orderBy(asc(checklistTemplates.kind), asc(checklistTemplates.name));
}

/** A person's checklists with their items. For the person and for People access. */
export async function listChecklists(user: SessionUser, userId: string) {
  if (userId !== user.id) assertCan(user, "employees");
  const lists = await db.select().from(checklists).where(eq(checklists.userId, userId)).orderBy(desc(checklists.createdAt));
  if (lists.length === 0) return [];
  const items = await db
    .select({ id: checklistItems.id, checklistId: checklistItems.checklistId, label: checklistItems.label, doneAt: checklistItems.doneAt, doneByName: users.name })
    .from(checklistItems)
    .leftJoin(users, eq(checklistItems.doneBy, users.id))
    .where(inArray(checklistItems.checklistId, lists.map((l) => l.id)))
    .orderBy(asc(checklistItems.position));
  return lists.map((list) => ({ ...list, items: items.filter((i) => i.checklistId === list.id) }));
}

/** Pay history, newest first. For the person themselves and for People access. */
export async function listCompensation(user: SessionUser, userId: string) {
  if (userId !== user.id) assertCan(user, "pay");
  return db
    .select({ id: compensation.id, effectiveDate: compensation.effectiveDate, amount: compensation.amount, period: compensation.period, note: compensation.note })
    .from(compensation)
    .where(eq(compensation.userId, userId))
    .orderBy(desc(compensation.effectiveDate), desc(compensation.createdAt));
}

// Reports --------------------------------------------------------------------

export async function getPeopleReport(user: SessionUser, today: string) {
  assertCan(user, "employees");
  assertCan(user, "leave");
  const year = Number(today.slice(0, 4));
  const [people, types, taken, summary] = await Promise.all([
    listDirectory(user),
    listLeaveTypes(),
    db
      .select({
        userId: leaveRequests.userId,
        typeId: leaveRequests.typeId,
        approved: sql<number>`coalesce(sum(${leaveRequests.halfDays}) filter (where ${leaveRequests.status} = 'approved'), 0)::int`,
        pending: sql<number>`coalesce(sum(${leaveRequests.halfDays}) filter (where ${leaveRequests.status} = 'pending'), 0)::int`,
      })
      .from(leaveRequests)
      .where(and(gte(leaveRequests.startDate, `${year}-01-01`), lte(leaveRequests.startDate, `${year}-12-31`)))
      .groupBy(leaveRequests.userId, leaveRequests.typeId),
    getAttendanceSummary(user, today.slice(0, 7)),
  ]);
  const tally = (key: (p: (typeof people)[number]) => string) => {
    const counts = new Map<string, number>();
    for (const p of people) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  const used = new Map(taken.map((t) => [`${t.userId}:${t.typeId}`, t]));
  return {
    year,
    headcount: people.length,
    byDepartment: tally((p) => p.department || "No department"),
    byType: tally((p) => p.employmentType ?? "full_time"),
    types,
    leave: people.map((p) => ({
      id: p.id,
      name: p.name,
      types: types.map((t) => {
        const row = used.get(`${p.id}:${t.id}`);
        return { typeId: t.id, approved: row?.approved ?? 0, pending: row?.pending ?? 0, ...leaveBalance(t.allowance, row?.approved ?? 0, row?.pending ?? 0) };
      }),
    })),
    attendance: summary,
  };
}
