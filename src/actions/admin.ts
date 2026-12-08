"use server";

import { and, eq, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { clients, notifications, roleEnum, users, workspace } from "@/db/schema";
import { assignableRoles, canManageUser } from "@/lib/access";
import { audit } from "@/lib/audit";
import { destroyAllSessions, requireAdmin, requireUser } from "@/lib/auth";
import { isHexColor } from "@/lib/brand";
import { parseMoney } from "@/lib/money";
import { isUniqueViolation } from "@/lib/db-errors";
import { fail, firstIssue, formValues, zEmail, zId, zName, zOptionalId, type FormState } from "@/lib/forms";
import { isValidTimeZone } from "@/lib/format";
import { hashPassword, passwordProblem } from "@/lib/password";

// Users ----------------------------------------------------------------------

const createUserSchema = z.object({
  name: zName("Name"),
  email: zEmail,
  role: z.enum(roleEnum.enumValues),
  clientId: zOptionalId.optional(),
  password: z.string(),
});

/**
 * Adds a team member or a client-portal user with a temporary password.
 * They are asked to choose their own password the first time they sign in.
 */
export async function createUserAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const parsed = createUserSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { name, email, role, password } = parsed.data;
  if (!assignableRoles(admin).includes(role)) return fail("You cannot create a user with that role.");
  const problem = passwordProblem(password);
  if (problem) return fail(`Temporary password: ${problem}`);

  let clientId: string | null = null;
  if (role === "client") {
    clientId = parsed.data.clientId ?? null;
    if (!clientId) return fail("Choose which client this person belongs to.");
    const [client] = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, clientId), isNull(clients.archivedAt)))
      .limit(1);
    if (!client) return fail("That client no longer exists.");
  }

  let userId: string;
  try {
    const [row] = await db
      .insert(users)
      .values({
        name,
        email,
        role,
        clientId,
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
      })
      .returning({ id: users.id });
    userId = row.id;
  } catch (err) {
    if (isUniqueViolation(err)) return fail("Someone with that email already has an account.");
    throw err;
  }
  await audit({
    actorId: admin.id,
    action: "user.create",
    entityType: "user",
    entityId: userId,
    summary: `added ${name} as ${role === "client" ? "a client user" : role}`,
  });
  refresh();
  return { ok: `${name} can now sign in with the temporary password.` };
}

async function manageableUser(adminId: string, adminRole: (typeof roleEnum.enumValues)[number], userId: string) {
  if (!zId.safeParse(userId).success) return null;
  const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!target) return null;
  if (!canManageUser({ id: adminId, role: adminRole, clientId: null }, target)) return null;
  return target;
}

export async function setUserActiveAction(userId: string, active: boolean): Promise<FormState> {
  const admin = await requireAdmin();
  const target = await manageableUser(admin.id, admin.role, userId);
  if (!target) return fail("You cannot change that account.");
  await db.update(users).set({ isActive: active }).where(eq(users.id, target.id));
  if (!active) await destroyAllSessions(target.id);
  await audit({
    actorId: admin.id,
    action: active ? "user.activate" : "user.deactivate",
    entityType: "user",
    entityId: target.id,
    summary: `${active ? "reactivated" : "deactivated"} ${target.name}`,
  });
  refresh();
  return { ok: active ? "Account reactivated." : "Account deactivated and signed out everywhere." };
}

export async function setUserRoleAction(userId: string, role: string): Promise<FormState> {
  const admin = await requireAdmin();
  const parsed = z.enum(["admin", "member"]).safeParse(role);
  if (!parsed.success) return fail("Choose admin or member.");
  const target = await manageableUser(admin.id, admin.role, userId);
  if (!target || target.role === "client") return fail("You cannot change that account.");
  if (!assignableRoles(admin).includes(parsed.data)) return fail("Only the owner can make someone an admin.");
  await db.update(users).set({ role: parsed.data }).where(eq(users.id, target.id));
  await audit({
    actorId: admin.id,
    action: "user.role",
    entityType: "user",
    entityId: target.id,
    summary: `changed ${target.name} from ${target.role} to ${parsed.data}`,
  });
  refresh();
  return { ok: "Role changed." };
}

export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const parsed = z.object({ userId: zId, password: z.string() }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const problem = passwordProblem(parsed.data.password);
  if (problem) return fail(problem);
  const target = await manageableUser(admin.id, admin.role, parsed.data.userId);
  if (!target) return fail("You cannot change that account.");
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(parsed.data.password),
      mustChangePassword: true,
      failedLogins: 0,
      lockedUntil: null,
    })
    .where(eq(users.id, target.id));
  await destroyAllSessions(target.id);
  await audit({
    actorId: admin.id,
    action: "user.password_reset",
    entityType: "user",
    entityId: target.id,
    summary: `reset the password of ${target.name}`,
  });
  refresh();
  return { ok: `${target.name} must sign in with the new temporary password.` };
}

/** Lets a member into the Sales module, or takes that away. Owners and admins always have it. */
export async function setSalesAccessAction(userId: string, allowed: boolean): Promise<FormState> {
  const admin = await requireAdmin();
  const target = await manageableUser(admin.id, admin.role, userId);
  if (!target || target.role !== "member") return fail("Sales access can only be changed for members.");
  await db.update(users).set({ salesAccess: allowed === true }).where(eq(users.id, target.id));
  await audit({
    actorId: admin.id,
    action: "user.sales_access",
    entityType: "user",
    entityId: target.id,
    summary: `${allowed ? "gave" : "removed"} Sales access ${allowed ? "to" : "from"} ${target.name}`,
  });
  refresh();
  return {};
}

/** Lets a member into the Finance module, or takes that away. Owners and admins always have it. */
export async function setFinanceAccessAction(userId: string, allowed: boolean): Promise<FormState> {
  const admin = await requireAdmin();
  const target = await manageableUser(admin.id, admin.role, userId);
  if (!target || target.role !== "member") return fail("Finance access can only be changed for members.");
  await db.update(users).set({ financeAccess: allowed === true }).where(eq(users.id, target.id));
  await audit({
    actorId: admin.id,
    action: "user.finance_access",
    entityType: "user",
    entityId: target.id,
    summary: `${allowed ? "gave" : "removed"} Finance access ${allowed ? "to" : "from"} ${target.name}`,
  });
  refresh();
  return {};
}

/** Lets a member do HR work, or takes that away. Owners and admins always can. */
export async function setPeopleAccessAction(userId: string, allowed: boolean): Promise<FormState> {
  const admin = await requireAdmin();
  const target = await manageableUser(admin.id, admin.role, userId);
  if (!target || target.role !== "member") return fail("People access can only be changed for members.");
  await db.update(users).set({ peopleAccess: allowed === true }).where(eq(users.id, target.id));
  await audit({
    actorId: admin.id,
    action: "user.people_access",
    entityType: "user",
    entityId: target.id,
    summary: `${allowed ? "gave" : "removed"} People access ${allowed ? "to" : "from"} ${target.name}`,
  });
  refresh();
  return {};
}

/**
 * Sets what an hour of someone's time costs the business. It feeds project
 * profit in Finance reports and is shown nowhere else. Empty clears it.
 */
export async function setCostRateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const raw = String(formData.get("costRate") ?? "").trim();
  const [target] = zId.safeParse(userId).success
    ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.id, userId)).limit(1)
    : [];
  if (!target || target.role === "client") return fail("That person could not be found.");
  const costRate = raw === "" ? null : parseMoney(raw);
  if (raw !== "" && costRate === null) return fail("Enter the hourly cost as a number, for example 35.");
  await db.update(users).set({ costRate }).where(eq(users.id, target.id));
  // The figure itself is left out of the audit summary on purpose.
  await audit({ actorId: admin.id, action: "user.cost_rate", entityType: "user", entityId: target.id, summary: `changed the hourly cost of ${target.name}` });
  refresh();
  return { ok: "Saved." };
}

// Workspace settings ---------------------------------------------------------

const workspaceSchema = z.object({
  name: zName("Workspace name"),
  brandColor: z.string().trim().refine(isHexColor, "Enter the brand colour as a hex code, for example #04EA86."),
  logoUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => v === "" || v.startsWith("/") || /^https:\/\/[^\s"'<>]+$/.test(v),
      "The logo must be an https:// address, or a path starting with / for a file in the public folder.",
    ),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, for example USD."),
  timezone: z.string().trim().refine(isValidTimeZone, "Enter a time zone such as Asia/Karachi."),
  weekStartsOn: z.enum(["0", "1", "6"]),
});

export async function updateWorkspaceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const parsed = workspaceSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { logoUrl, weekStartsOn, brandColor, ...rest } = parsed.data;
  await db
    .update(workspace)
    .set({
      ...rest,
      brandColor: brandColor.toUpperCase(),
      logoUrl: logoUrl === "" ? null : logoUrl,
      weekStartsOn: Number(weekStartsOn),
    })
    .where(eq(workspace.id, 1));
  await audit({
    actorId: admin.id,
    action: "workspace.update",
    entityType: "workspace",
    entityId: "1",
    summary: "updated the workspace settings",
  });
  refresh();
  return { ok: "Settings saved." };
}

// Notifications --------------------------------------------------------------

export async function markAllReadAction(): Promise<void> {
  const user = await requireUser();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
  refresh();
}

/** Marks one notification read and goes to what it points at. */
export async function openNotificationAction(notificationId: string): Promise<void> {
  const user = await requireUser();
  if (!zId.safeParse(notificationId).success) redirect("/inbox");
  const [row] = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, user.id)))
    .returning({ link: notifications.link });
  // Links are written by the server and always start with a slash.
  redirect(row && row.link.startsWith("/") && !row.link.startsWith("//") ? row.link : "/inbox");
}
