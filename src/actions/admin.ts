"use server";

import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, type Tx } from "@/db/client";
import { clients, notifications, recoveryCodes, roles, users, workspace } from "@/db/schema";
import { canAssignRole, canManageUser } from "@/lib/access";
import { audit } from "@/lib/audit";
import { destroyAllSessions, requireCan, requireUser, type SessionUser } from "@/lib/auth";
import { isHexColor } from "@/lib/brand";
import { isUniqueViolation } from "@/lib/db-errors";
import { emailBrand, emailReady, queueEmail } from "@/lib/email/outbox";
import { inviteEmail, passwordResetEmail } from "@/lib/email/templates";
import { fail, firstIssue, formValues, zEmail, zId, zName, zOptionalId, type FormState } from "@/lib/forms";
import { isValidTimeZone } from "@/lib/format";
import { parseMoney } from "@/lib/money";
import { appOrigin } from "@/lib/origin";
import { hashPassword } from "@/lib/password";
import { INVITE_HOURS, issueToken, RESET_MINUTES } from "@/lib/tokens";

// Users ----------------------------------------------------------------------

const inviteSchema = z.object({
  name: zName("Name"),
  email: zEmail,
  roleId: zId,
  clientId: zOptionalId.optional(),
});

type Invitee = { id: string; name: string; email: string };

/**
 * Issues an invitation link and queues its email, in the caller's transaction.
 * Returns the link when email is not set up, so it can be handed over another way.
 */
async function sendInvite(tx: Tx, inviter: SessionUser, invitee: Invitee, role: { name: string; kind: string }, origin: string): Promise<string | null> {
  const token = await issueToken({ userId: invitee.id, kind: "invite", createdBy: inviter.id }, tx);
  const brand = await emailBrand(origin, tx);
  const link = `${brand.appUrl}/invite/${token}`;
  const ready = await emailReady();
  if (!ready.ready) return link;
  await queueEmail(
    {
      ...inviteEmail(brand, { name: invitee.name, inviterName: inviter.name, roleName: role.name, link, hours: INVITE_HOURS, portal: role.kind === "client" }),
      to: invitee.email,
      toName: invitee.name,
      template: "invite",
      entityType: "user",
      entityId: invitee.id,
      userId: invitee.id,
      createdBy: inviter.id,
    },
    tx,
  );
  return null;
}

const LINK_NOTE = "Email is not set up yet, so nothing was sent. Copy this link and give it to them yourself. It works once.";

/**
 * Adds a team member or a client-portal user and emails them an invitation.
 * They choose their own password from the link, which works for 72 hours.
 */
export async function inviteUserAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = inviteSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { name, email, roleId } = parsed.data;
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
  if (!role) return fail("That role no longer exists. Reload the page.");
  if (!canAssignRole(admin, role)) return fail("You cannot give someone that role.");

  let clientId: string | null = null;
  if (role.kind === "client") {
    clientId = parsed.data.clientId ?? null;
    if (!clientId) return fail("Choose which client this person belongs to.");
    const [client] = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, clientId), isNull(clients.archivedAt)))
      .limit(1);
    if (!client) return fail("That client no longer exists.");
  }

  const origin = await appOrigin();
  // Until the invitation is accepted the account holds a random password nobody knows.
  const passwordHash = await hashPassword(randomBytes(24).toString("base64url"));
  let link: string | null;
  try {
    link = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(users)
        .values({ name, email, role: role.kind, roleId: role.id, clientId, passwordHash, passwordSetAt: null })
        .returning({ id: users.id });
      await audit(
        { actorId: admin.id, action: "user.invite", entityType: "user", entityId: row.id, summary: `invited ${name} as ${role.name}` },
        tx,
      );
      return sendInvite(tx, admin, { id: row.id, name, email }, role, origin);
    });
  } catch (err) {
    if (isUniqueViolation(err)) return fail("Someone with that email already has an account.");
    throw err;
  }
  refresh();
  return link ? { ok: `${name} is added. ${LINK_NOTE}`, link } : { ok: `Invitation sent to ${email}. The link works for ${INVITE_HOURS} hours.` };
}

async function manageableUser(admin: SessionUser, userId: string) {
  if (!zId.safeParse(userId).success) return null;
  const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!target) return null;
  if (!canManageUser(admin, target)) return null;
  return target;
}

/** Sends a fresh invitation to someone who has not accepted theirs yet. The earlier link stops working. */
export async function resendInviteAction(userId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const target = await manageableUser(admin, userId);
  if (!target || !target.isActive) return fail("You cannot change that account.");
  if (target.passwordSetAt) return fail(`${target.name} has already accepted their invitation.`);
  const [role] = await db.select().from(roles).where(eq(roles.id, target.roleId)).limit(1);
  if (!role) return fail("That person's role no longer exists.");
  const origin = await appOrigin();
  const link = await db.transaction(async (tx) => {
    await audit({ actorId: admin.id, action: "user.invite_resend", entityType: "user", entityId: target.id, summary: `sent ${target.name} a new invitation` }, tx);
    return sendInvite(tx, admin, target, role, origin);
  });
  refresh();
  return link ? { ok: LINK_NOTE, link } : { ok: `A new invitation is on its way to ${target.email}.` };
}

export async function setUserActiveAction(userId: string, active: boolean): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const target = await manageableUser(admin, userId);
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

/** Changes what someone may do by giving them another role. Team members keep team roles; client users keep client roles. */
export async function setUserRoleAction(userId: string, roleId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(roleId).success) return fail("Choose a role.");
  const target = await manageableUser(admin, userId);
  if (!target) return fail("You cannot change that account.");
  const [[role], [previous]] = await Promise.all([
    db.select().from(roles).where(eq(roles.id, roleId)).limit(1),
    db.select({ name: roles.name }).from(roles).where(eq(roles.id, target.roleId)).limit(1),
  ]);
  if (!role) return fail("That role no longer exists. Reload the page.");
  if (!canAssignRole(admin, role)) return fail(role.kind === "admin" ? "Only the owner can make someone an admin." : "You cannot give someone that role.");
  if ((role.kind === "client") !== (target.role === "client")) {
    return fail(target.role === "client" ? "A client user can only hold a client role." : "A team member can only hold a team role.");
  }
  if (role.id === target.roleId) return {};
  await db.update(users).set({ roleId: role.id, role: role.kind }).where(eq(users.id, target.id));
  await audit({
    actorId: admin.id,
    action: "user.role",
    entityType: "user",
    entityId: target.id,
    summary: `changed the role of ${target.name} from ${previous?.name ?? "unknown"} to ${role.name}`,
    meta: { from: target.roleId, to: role.id },
  });
  refresh();
  return { ok: "Role changed. It applies from their next click." };
}

/** Emails someone a link to choose a new password, and signs them out everywhere. */
export async function sendPasswordResetAction(userId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const target = await manageableUser(admin, userId);
  if (!target || !target.isActive) return fail("You cannot change that account.");
  if (!target.passwordSetAt) return fail(`${target.name} has not accepted their invitation yet. Send a new invitation instead.`);
  const origin = await appOrigin();
  const ready = await emailReady();
  const link = await db.transaction(async (tx) => {
    const token = await issueToken({ userId: target.id, kind: "reset", createdBy: admin.id }, tx);
    const brand = await emailBrand(origin, tx);
    const url = `${brand.appUrl}/reset/${token}`;
    await tx.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, target.id));
    await audit({ actorId: admin.id, action: "user.password_reset_send", entityType: "user", entityId: target.id, summary: `sent ${target.name} a password reset link` }, tx);
    if (!ready.ready) return url;
    await queueEmail(
      {
        ...passwordResetEmail(brand, { name: target.name, link: url, minutes: RESET_MINUTES }),
        to: target.email,
        toName: target.name,
        template: "password_reset",
        entityType: "user",
        entityId: target.id,
        userId: target.id,
        createdBy: admin.id,
      },
      tx,
    );
    return null;
  });
  await destroyAllSessions(target.id);
  refresh();
  return link ? { ok: LINK_NOTE, link } : { ok: `A reset link is on its way to ${target.email}. It works for ${RESET_MINUTES} minutes.` };
}

/** For someone who lost their phone: removes their two-factor set-up so they can set it up again at next sign-in. */
export async function resetTwoFactorAction(userId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const target = await manageableUser(admin, userId);
  if (!target) return fail("You cannot change that account.");
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, target.id));
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, target.id));
    await audit({ actorId: admin.id, action: "user.two_factor_reset", entityType: "user", entityId: target.id, summary: `reset two-factor sign-in for ${target.name}` }, tx);
  });
  await destroyAllSessions(target.id);
  refresh();
  return { ok: `${target.name} is signed out and will set up two-factor sign-in again.` };
}

/**
 * Sets what an hour of someone's time costs the business. It feeds project
 * profit in Finance reports and is shown nowhere else. Empty clears it.
 */
export async function setCostRateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("pay", "edit");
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
  const admin = await requireCan("settings", "edit");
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

/** Marks everything read, or only one module's notifications when a module is given. */
export async function markAllReadAction(moduleKey?: string): Promise<void> {
  const user = await requireUser();
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt), typeof moduleKey === "string" && moduleKey ? eq(notifications.module, moduleKey) : undefined));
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
