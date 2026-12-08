"use server";

import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { z } from "zod";
import { db, type Tx } from "@/db/client";
import {
  attendance,
  checklistItems,
  checklistKindEnum,
  checklistTemplates,
  checklists,
  compensation,
  employees,
  employmentTypeEnum,
  holidays,
  leaveRequests,
  leaveTypes,
  payPeriodEnum,
  users,
  workspace,
} from "@/db/schema";
import { can } from "@/lib/access";
import { activeUserIdsWhere } from "@/lib/role-data";
import { audit, notify } from "@/lib/audit";
import { requireCan, requireStaff } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { fail, firstIssue, formValues, zCheckbox, zId, zName, zOptionalDate, zOptionalId, type FormState } from "@/lib/forms";
import { formatDate, isIsoDate, todayInZone } from "@/lib/format";
import { parseMoney } from "@/lib/money";
import { canDecideLeave, halfDaysText, parseAllowance, parseChecklistItems, rangesOverlap, workingHalfDays } from "@/lib/people";

const zOpt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters.`)
    .optional()
    .transform((v) => v ?? "");
const zOptId = zOptionalId.optional().transform((v) => v ?? null);
const zOptDate = zOptionalDate.optional().transform((v) => v ?? null);
const zOptEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .optional()
  .transform((v) => v ?? "")
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address.");

const staffRoles = ["owner", "admin", "member"] as const;

async function staffMember(id: string) {
  const [row] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.id, id), inArray(users.role, staffRoles)))
    .limit(1);
  return row ?? null;
}

async function settings() {
  const [ws] = await db.select({ timezone: workspace.timezone, weekendDays: workspace.weekendDays }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws) throw new Error("The workspace has not been set up.");
  return ws;
}

/** Everyone whose role lets them decide any leave request. */
function peopleTeamIds(tx: Tx): Promise<string[]> {
  return activeUserIdsWhere((role) => can(role, "leave", "approve"), tx);
}

// Employee records -----------------------------------------------------------------

/** Job, department, dates, manager and HR notes. People access only. */
export async function updateEmploymentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("employees", "edit");
  const parsed = z
    .object({
      userId: zId,
      jobTitle: zOpt(120),
      department: zOpt(80),
      employmentType: z.enum(employmentTypeEnum.enumValues),
      startDate: zOptDate,
      endDate: zOptDate,
      managerId: zOptId,
      hrNotes: zOpt(5000),
    })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { userId, ...values } = parsed.data;
  const person = await staffMember(userId);
  if (!person) return fail("That person could not be found.");
  if (values.managerId === userId) return fail("Someone cannot be their own manager.");
  if (values.managerId && !(await staffMember(values.managerId))) return fail("Choose a manager who is on the team.");
  if (values.startDate && values.endDate && values.endDate < values.startDate) return fail("The end date cannot be before the start date.");
  await db
    .insert(employees)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: employees.userId, set: { ...values, updatedAt: new Date() } });
  await audit({ actorId: user.id, action: "employee.update", entityType: "employee", entityId: userId, summary: `updated the employment record of ${person.name}` });
  refresh();
  return { ok: "Saved." };
}

/** Phone, personal email, address and emergency contact. The person themselves, or People access. */
export async function updateContactDetailsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const parsed = z
    .object({ userId: zId, phone: zOpt(40), personalEmail: zOptEmail, address: zOpt(500), emergencyName: zOpt(120), emergencyPhone: zOpt(40) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { userId, ...values } = parsed.data;
  if (userId !== user.id && !can(user, "employees", "edit")) return fail("You can only change your own details.");
  const person = await staffMember(userId);
  if (!person) return fail("That person could not be found.");
  await db
    .insert(employees)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: employees.userId, set: { ...values, updatedAt: new Date() } });
  await audit({ actorId: user.id, action: "employee.contact", entityType: "employee", entityId: userId, summary: userId === user.id ? "updated their own contact details" : `updated the contact details of ${person.name}` });
  refresh();
  return { ok: "Saved." };
}

// Leave ----------------------------------------------------------------------------

export async function requestLeaveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const parsed = z
    .object({ typeId: zId, startDate: z.string(), endDate: z.string().optional(), halfDay: zCheckbox, reason: zOpt(500) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail("Choose the kind of leave and the dates.");
  const { typeId, halfDay, reason } = parsed.data;
  const startDate = parsed.data.startDate;
  const endDate = halfDay ? startDate : parsed.data.endDate || startDate;
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) return fail("Enter the first and last day of the leave.");
  if (endDate < startDate) return fail("The last day cannot be before the first day.");
  const [type] = await db.select().from(leaveTypes).where(and(eq(leaveTypes.id, typeId), isNull(leaveTypes.archivedAt))).limit(1);
  if (!type) return fail("That kind of leave is no longer offered.");
  const ws = await settings();
  const daysOff = await db.select({ day: holidays.day }).from(holidays).where(and(gte(holidays.day, startDate), lte(holidays.day, endDate)));
  const halfDays = workingHalfDays(startDate, endDate, { halfDay, weekendDays: ws.weekendDays, holidays: daysOff.map((d) => d.day) });
  if (halfDays === 0) return fail("Those dates hold no working days, so there is nothing to request.");
  if (halfDays > 366) return fail("That is more than half a year. Split it into shorter requests.");

  const result = await db.transaction(async (tx): Promise<{ error: string } | { ok: true }> => {
    const mine = await tx
      .select({ startDate: leaveRequests.startDate, endDate: leaveRequests.endDate })
      .from(leaveRequests)
      .where(and(eq(leaveRequests.userId, user.id), inArray(leaveRequests.status, ["pending", "approved"])));
    const clash = mine.find((r) => rangesOverlap(r.startDate, r.endDate, startDate, endDate));
    if (clash) return { error: `You already have leave from ${clash.startDate} to ${clash.endDate} that overlaps these dates.` };
    const [row] = await tx
      .insert(leaveRequests)
      .values({ userId: user.id, typeId, startDate, endDate, halfDays, reason })
      .returning({ id: leaveRequests.id });
    const [me] = await tx.select({ managerId: employees.managerId }).from(employees).where(eq(employees.userId, user.id)).limit(1);
    const deciders = new Set([...(await peopleTeamIds(tx)), ...(me?.managerId ? [me.managerId] : [])]);
    await audit({ actorId: user.id, action: "leave.request", entityType: "leave", entityId: row.id, summary: `asked for ${halfDaysText(halfDays)} of leave` }, tx);
    await notify({ userIds: [...deciders], actorId: user.id, event: "approval_needed", module: "people", title: `${user.name} asked for ${halfDaysText(halfDays)} of leave`, link: "/leave?show=decide" }, tx);
    return { ok: true };
  });
  if ("error" in result) return fail(result.error);
  refresh();
  return { ok: `Request sent for ${halfDaysText(halfDays)}.` };
}

export async function decideLeaveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const parsed = z.object({ id: zId, decision: z.enum(["approved", "rejected"]), note: zOpt(300) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, decision, note } = parsed.data;
  if (decision === "rejected" && !note) return fail("Say why the request is rejected.");
  const ws = await settings();
  const problem = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, id)).for("update").limit(1);
    if (!request) return "That request no longer exists.";
    if (request.status !== "pending") return "This request has already been decided.";
    const [record] = await tx.select({ managerId: employees.managerId }).from(employees).where(eq(employees.userId, request.userId)).limit(1);
    if (!canDecideLeave(user, request, record?.managerId ?? null)) return "This request is for their manager or HR to decide.";
    await tx.update(leaveRequests).set({ status: decision, decidedBy: user.id, decidedAt: new Date(), decisionNote: note }).where(eq(leaveRequests.id, id));
    await audit({ actorId: user.id, action: `leave.${decision}`, entityType: "leave", entityId: id, summary: `${decision} a leave request of ${halfDaysText(request.halfDays)}` }, tx);
    const today = todayInZone(ws.timezone);
    await notify(
      { userIds: [request.userId], actorId: user.id, event: "approval_decided", module: "people", title: `Your leave from ${formatDate(request.startDate, today)} was ${decision}`, link: "/leave" },
      tx,
    );
    return null;
  });
  if (problem) return fail(problem);
  refresh();
  return { ok: decision === "approved" ? "Approved." : "Rejected." };
}

/** People withdraw their own requests while pending, or approved leave that has not started. People access can cancel any. */
export async function cancelLeaveAction(requestId: string): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(requestId).success) return fail("That request could not be found.");
  const ws = await settings();
  const today = todayInZone(ws.timezone);
  const [request] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).limit(1);
  if (!request) return fail("That request no longer exists.");
  if (request.status !== "pending" && request.status !== "approved") return fail("This request is already closed.");
  const own = request.userId === user.id;
  if (!own && !can(user, "leave", "edit")) return fail("You can only cancel your own leave.");
  if (own && !can(user, "leave", "edit") && request.status === "approved" && request.startDate <= today) {
    return fail("This leave has already started. Ask HR to change it.");
  }
  await db.update(leaveRequests).set({ status: "cancelled" }).where(eq(leaveRequests.id, requestId));
  await audit({ actorId: user.id, action: "leave.cancel", entityType: "leave", entityId: requestId, summary: `cancelled a leave request of ${halfDaysText(request.halfDays)}` });
  refresh();
  return { ok: "Leave cancelled." };
}

export async function saveLeaveTypeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ id: zOptId, name: zName("A name", 60), allowance: z.string().optional(), paid: zCheckbox }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const allowance = parseAllowance(parsed.data.allowance ?? "");
  if (allowance === null) return fail("Enter the yearly allowance in days, in whole or half days, for example 20 or 12.5.");
  const values = { name: parsed.data.name, allowance, paid: parsed.data.paid };
  if (parsed.data.id) {
    const updated = await db.update(leaveTypes).set(values).where(eq(leaveTypes.id, parsed.data.id)).returning({ id: leaveTypes.id });
    if (updated.length === 0) return fail("That kind of leave no longer exists.");
  } else {
    const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${leaveTypes.position}), -1) + 1` }).from(leaveTypes);
    await db.insert(leaveTypes).values({ ...values, position: next });
  }
  await audit({ actorId: admin.id, action: "leave_type.save", entityType: "leave", entityId: parsed.data.id ?? "new", summary: `saved the leave type ${values.name}` });
  refresh();
  return { ok: "Saved." };
}

export async function setLeaveTypeArchivedAction(typeId: string, archived: boolean): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(typeId).success) return fail("That kind of leave could not be found.");
  const [row] = await db.update(leaveTypes).set({ archivedAt: archived ? new Date() : null }).where(eq(leaveTypes.id, typeId)).returning({ name: leaveTypes.name });
  if (!row) return fail("That kind of leave no longer exists.");
  await audit({ actorId: admin.id, action: "leave_type.archive", entityType: "leave", entityId: typeId, summary: `${archived ? "archived" : "restored"} the leave type ${row.name}` });
  refresh();
  return {};
}

export async function addHolidayAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ day: z.string(), name: zName("A name", 80) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  if (!isIsoDate(parsed.data.day)) return fail("Enter the date of the holiday.");
  try {
    await db.insert(holidays).values(parsed.data);
  } catch (err) {
    if (isUniqueViolation(err)) return fail("There is already a holiday on that date.");
    throw err;
  }
  await audit({ actorId: admin.id, action: "holiday.add", entityType: "leave", entityId: parsed.data.day, summary: `added the public holiday ${parsed.data.name}` });
  refresh();
  return { ok: `${parsed.data.name} added.` };
}

export async function deleteHolidayAction(holidayId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(holidayId).success) return fail("That holiday could not be found.");
  const [row] = await db.delete(holidays).where(eq(holidays.id, holidayId)).returning({ name: holidays.name });
  if (!row) return fail("That holiday no longer exists.");
  await audit({ actorId: admin.id, action: "holiday.delete", entityType: "leave", entityId: holidayId, summary: `removed the public holiday ${row.name}` });
  refresh();
  return {};
}

/** Which weekdays are not working days. At least one day of the week has to remain a working day. */
export async function setWeekendAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const days = [...new Set(formData.getAll("weekend").map((v) => Number(v)))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (days.length > 6) return fail("At least one day of the week has to be a working day.");
  await db.update(workspace).set({ weekendDays: days }).where(eq(workspace.id, 1));
  await audit({ actorId: admin.id, action: "workspace.weekend", entityType: "workspace", entityId: "1", summary: "changed the working week" });
  refresh();
  return { ok: "Saved. Leave already requested keeps the days it was counted with." };
}

// Attendance -----------------------------------------------------------------------

export async function checkInAction(): Promise<FormState> {
  const user = await requireStaff();
  const ws = await settings();
  try {
    await db.insert(attendance).values({ userId: user.id, workDate: todayInZone(ws.timezone), checkIn: new Date() });
  } catch (err) {
    // The database allows one open check-in per person.
    if (isUniqueViolation(err)) return fail("You are already checked in.");
    throw err;
  }
  refresh();
  return { ok: "Checked in." };
}

export async function checkOutAction(): Promise<FormState> {
  const user = await requireStaff();
  const closed = await db
    .update(attendance)
    .set({ checkOut: new Date() })
    .where(and(eq(attendance.userId, user.id), isNull(attendance.checkOut)))
    .returning({ id: attendance.id });
  if (closed.length === 0) return fail("You are not checked in.");
  refresh();
  return { ok: "Checked out." };
}

/** Sets how long a check-in lasted, for one that was never closed or was wrong. People access only. */
export async function correctAttendanceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("leave", "edit");
  const parsed = z.object({ id: zId, hours: z.string().trim().regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter the hours worked, for example 8 or 7.5.") }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const hours = Number(parsed.data.hours);
  if (hours <= 0 || hours > 24) return fail("Enter between 0 and 24 hours.");
  const [row] = await db.select().from(attendance).where(eq(attendance.id, parsed.data.id)).limit(1);
  if (!row) return fail("That entry no longer exists.");
  await db
    .update(attendance)
    .set({ checkOut: new Date(row.checkIn.getTime() + Math.round(hours * 3_600_000)), editedBy: user.id })
    .where(eq(attendance.id, row.id));
  await audit({ actorId: user.id, action: "attendance.correct", entityType: "attendance", entityId: row.id, summary: `corrected an attendance entry for ${row.workDate}`, meta: { userId: row.userId, hours } });
  refresh();
  return { ok: "Corrected." };
}

export async function deleteAttendanceAction(entryId: string): Promise<FormState> {
  const user = await requireCan("leave", "edit");
  if (!zId.safeParse(entryId).success) return fail("That entry could not be found.");
  const [row] = await db.delete(attendance).where(eq(attendance.id, entryId)).returning({ workDate: attendance.workDate, userId: attendance.userId });
  if (!row) return fail("That entry no longer exists.");
  await audit({ actorId: user.id, action: "attendance.delete", entityType: "attendance", entityId: entryId, summary: `deleted an attendance entry for ${row.workDate}`, meta: { userId: row.userId } });
  refresh();
  return {};
}

// Checklists -----------------------------------------------------------------------

export async function saveChecklistTemplateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z
    .object({ id: zOptId, name: zName("A name", 80), kind: z.enum(checklistKindEnum.enumValues), items: z.string().max(8000) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const items = parseChecklistItems(parsed.data.items);
  if (items.length === 0) return fail("Add at least one step, one per line.");
  const values = { name: parsed.data.name, kind: parsed.data.kind, items };
  if (parsed.data.id) {
    const updated = await db.update(checklistTemplates).set(values).where(eq(checklistTemplates.id, parsed.data.id)).returning({ id: checklistTemplates.id });
    if (updated.length === 0) return fail("That checklist no longer exists.");
  } else {
    await db.insert(checklistTemplates).values(values);
  }
  await audit({ actorId: admin.id, action: "checklist_template.save", entityType: "checklist", entityId: parsed.data.id ?? "new", summary: `saved the checklist template ${values.name}` });
  refresh();
  return { ok: "Saved." };
}

export async function setChecklistTemplateArchivedAction(templateId: string, archived: boolean): Promise<FormState> {
  await requireCan("settings", "edit");
  if (!zId.safeParse(templateId).success) return fail("That checklist could not be found.");
  await db.update(checklistTemplates).set({ archivedAt: archived ? new Date() : null }).where(eq(checklistTemplates.id, templateId));
  refresh();
  return {};
}

/** Starts a checklist for a person by copying a template's steps. */
export async function startChecklistAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("employees", "edit");
  const parsed = z.object({ userId: zId, templateId: zId }).safeParse(formValues(formData));
  if (!parsed.success) return fail("Choose a checklist to start.");
  const person = await staffMember(parsed.data.userId);
  if (!person) return fail("That person could not be found.");
  const [template] = await db.select().from(checklistTemplates).where(and(eq(checklistTemplates.id, parsed.data.templateId), isNull(checklistTemplates.archivedAt))).limit(1);
  if (!template) return fail("That checklist is no longer available.");
  await db.transaction(async (tx) => {
    const [list] = await tx
      .insert(checklists)
      .values({ userId: person.id, name: template.name, kind: template.kind, createdBy: user.id })
      .returning({ id: checklists.id });
    await tx.insert(checklistItems).values(template.items.map((label, position) => ({ checklistId: list.id, label, position })));
    await audit({ actorId: user.id, action: "checklist.start", entityType: "checklist", entityId: list.id, summary: `started the checklist ${template.name} for ${person.name}` }, tx);
  });
  refresh();
  return { ok: `${template.name} started.` };
}

/** Ticks or unticks a step. The person the checklist is for can do it, and so can People access. */
export async function toggleChecklistItemAction(itemId: string, done: boolean): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(itemId).success) return fail("That step could not be found.");
  const [item] = await db
    .select({ id: checklistItems.id, ownerId: checklists.userId })
    .from(checklistItems)
    .innerJoin(checklists, eq(checklistItems.checklistId, checklists.id))
    .where(eq(checklistItems.id, itemId))
    .limit(1);
  if (!item) return fail("That step no longer exists.");
  if (item.ownerId !== user.id && !can(user, "employees", "edit")) return fail("This checklist belongs to someone else.");
  await db.update(checklistItems).set({ doneAt: done ? new Date() : null, doneBy: done ? user.id : null }).where(eq(checklistItems.id, itemId));
  refresh();
  return {};
}

export async function deleteChecklistAction(checklistId: string): Promise<FormState> {
  const user = await requireCan("employees", "edit");
  if (!zId.safeParse(checklistId).success) return fail("That checklist could not be found.");
  const [row] = await db.delete(checklists).where(eq(checklists.id, checklistId)).returning({ name: checklists.name });
  if (!row) return fail("That checklist no longer exists.");
  await audit({ actorId: user.id, action: "checklist.delete", entityType: "checklist", entityId: checklistId, summary: `deleted the checklist ${row.name}` });
  refresh();
  return {};
}

// Pay records ------------------------------------------------------------------------

export async function addCompensationAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("pay", "edit");
  const parsed = z
    .object({ userId: zId, effectiveDate: z.string(), amount: z.string(), period: z.enum(payPeriodEnum.enumValues), note: zOpt(300) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { userId, effectiveDate, period, note } = parsed.data;
  if (!isIsoDate(effectiveDate)) return fail("Enter the date the pay applies from.");
  const amount = parseMoney(parsed.data.amount);
  if (amount === null || amount === 0) return fail("Enter the pay as a number above zero.");
  const person = await staffMember(userId);
  if (!person) return fail("That person could not be found.");
  const [row] = await db.insert(compensation).values({ userId, effectiveDate, amount, period, note, createdBy: user.id }).returning({ id: compensation.id });
  // The amount is left out of the audit log on purpose.
  await audit({ actorId: user.id, action: "compensation.add", entityType: "compensation", entityId: row.id, summary: `added a pay record for ${person.name}` });
  refresh();
  return { ok: "Pay record added." };
}

export async function deleteCompensationAction(recordId: string): Promise<FormState> {
  const user = await requireCan("pay", "edit");
  if (!zId.safeParse(recordId).success) return fail("That record could not be found.");
  const [row] = await db.delete(compensation).where(eq(compensation.id, recordId)).returning({ userId: compensation.userId });
  if (!row) return fail("That record no longer exists.");
  await audit({ actorId: user.id, action: "compensation.delete", entityType: "compensation", entityId: recordId, summary: "deleted a pay record", meta: { userId: row.userId } });
  refresh();
  return {};
}
