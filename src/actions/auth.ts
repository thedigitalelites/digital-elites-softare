"use server";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { recoveryCodes, roles, users, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import { cookieSecure, createSession, destroyAllSessions, destroySession, getCurrentUser, homeFor, requireUser } from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { emailBrand, queueEmail } from "@/lib/email/outbox";
import { passwordResetEmail } from "@/lib/email/templates";
import { fail, firstIssue, formValues, zEmail, zName, type FormState } from "@/lib/forms";
import { isValidTimeZone } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";
import { callerKey, withinLimit } from "@/lib/rate-limit";
import { decrypt } from "@/lib/secret";
import { findToken, issueToken, MFA_MINUTES, RESET_MINUTES, consumeToken } from "@/lib/tokens";
import { hashRecoveryCode, looksLikeRecoveryCode, verifyTotp } from "@/lib/totp";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const MFA_COOKIE = "tde_mfa";

class SetupAlreadyDone extends Error {}

const setupSchema = z.object({
  company: zName("Company name"),
  name: zName("Your name"),
  email: zEmail,
  password: z.string(),
  timezone: z.string().trim().max(64),
});

/** First-run setup: creates the workspace and its owner. Works only while no user exists. */
export async function setupAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = setupSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { company, name, email, password } = parsed.data;
  const problem = passwordProblem(password);
  if (problem) return fail(problem);
  const timezone = isValidTimeZone(parsed.data.timezone) && parsed.data.timezone ? parsed.data.timezone : "UTC";

  const passwordHash = await hashPassword(password);
  let ownerId: string;
  try {
    ownerId = await db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(users);
      if (n > 0) throw new SetupAlreadyDone();
      // The fixed primary key makes a second, concurrent setup fail here.
      await tx.insert(workspace).values({ id: 1, name: company, timezone });
      const [ownerRole] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.key, "owner")).limit(1);
      if (!ownerRole) throw new Error("The built-in roles are missing. Run the database migrations first.");
      const [owner] = await tx
        .insert(users)
        .values({ email, name, passwordHash, role: "owner", roleId: ownerRole.id, passwordSetAt: new Date() })
        .returning({ id: users.id });
      await audit(
        {
          actorId: owner.id,
          action: "workspace.setup",
          entityType: "workspace",
          entityId: "1",
          summary: `set up the workspace ${company}`,
        },
        tx,
      );
      return owner.id;
    });
  } catch (err) {
    if (err instanceof SetupAlreadyDone || isUniqueViolation(err)) {
      return fail("Setup is already complete. Sign in instead.");
    }
    throw err;
  }

  await createSession(ownerId);
  // The owner's role requires two-factor sign-in, so the app sends them to set it up next.
  redirect("/");
}

const loginSchema = z.object({ email: zEmail, password: z.string().min(1, "Enter your password.") });

const LOGIN_FAILED =
  "That email and password do not match. After several failed attempts an account is locked for 15 minutes.";

/** Counts a failed password or code, locking the account after too many. */
async function countFailure(userId: string, failedSoFar: number): Promise<void> {
  const failedLogins = failedSoFar + 1;
  await db
    .update(users)
    .set({
      failedLogins: failedLogins >= MAX_FAILED_LOGINS ? 0 : failedLogins,
      lockedUntil: failedLogins >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
    })
    .where(eq(users.id, userId));
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { email, password } = parsed.data;

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const now = new Date();
  const locked = Boolean(user?.lockedUntil && user.lockedUntil > now);
  // Always run one comparison so timing does not reveal whether the account exists.
  const matches = await verifyPassword(password, user?.passwordHash ?? (await dummyHash()));

  // Someone invited who has not accepted yet has no password of their own to sign in with.
  if (!user || locked || !matches || !user.isActive || !user.passwordSetAt) {
    if (user && !locked && !matches) await countFailure(user.id, user.failedLogins);
    return fail(LOGIN_FAILED);
  }

  if (user.totpEnabledAt) {
    // The password was right. The session starts only after the code from the authenticator app.
    const token = await issueToken({ userId: user.id, kind: "mfa" });
    (await cookies()).set(MFA_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: cookieSecure(), path: "/", maxAge: MFA_MINUTES * 60 });
    redirect("/login/verify");
  }

  await db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: now }).where(eq(users.id, user.id));
  await createSession(user.id);
  await audit({ actorId: user.id, action: "session.login", entityType: "session", entityId: user.id, summary: "signed in" });
  redirect(user.mustChangePassword ? "/account" : homeFor(user.role));
}

const CODE_FAILED = "That code is not right. Check the app shows this account, and that your phone's clock is correct.";

/** Second step of sign-in: a code from the authenticator app, or one of the recovery codes. */
export async function verifyTwoFactorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const code = String(formData.get("code") ?? "").trim();
  if (!code) return fail("Enter the 6-digit code from your authenticator app.");
  const jar = await cookies();
  const pending = await findToken(jar.get(MFA_COOKIE)?.value ?? "", "mfa");
  if (!pending) {
    jar.delete(MFA_COOKIE);
    redirect("/login?expired=1");
  }
  const [user] = await db.select().from(users).where(eq(users.id, pending.userId)).limit(1);
  if (!user || !user.isActive || !user.totpEnabledAt || !user.totpSecret) {
    jar.delete(MFA_COOKIE);
    redirect("/login");
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) return fail("This account is locked for 15 minutes after several failed attempts.");

  let usedRecovery = false;
  let step: number | null = null;
  if (looksLikeRecoveryCode(code)) {
    const rows = await db
      .update(recoveryCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(recoveryCodes.userId, user.id), eq(recoveryCodes.codeHash, hashRecoveryCode(code)), isNull(recoveryCodes.usedAt)))
      .returning({ id: recoveryCodes.id });
    usedRecovery = rows.length === 1;
  } else {
    const secret = decrypt(user.totpSecret, "totp");
    step = secret ? verifyTotp(secret, code, new Date(), user.totpLastStep) : null;
  }
  if (step !== null) {
    // Claim the code in one statement, so the same code cannot finish two sign-ins that race each other.
    const claimed = await db
      .update(users)
      .set({ totpLastStep: step })
      .where(and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
      .returning({ id: users.id });
    if (claimed.length === 0) step = null;
  }
  if (!usedRecovery && step === null) {
    await countFailure(user.id, user.failedLogins);
    return fail(CODE_FAILED);
  }

  if (!(await consumeToken(pending.id))) redirect("/login");
  jar.delete(MFA_COOKIE);
  await db
    .update(users)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, user.id));
  await createSession(user.id);
  await audit({
    actorId: user.id,
    action: "session.login",
    entityType: "session",
    entityId: user.id,
    summary: usedRecovery ? "signed in with a recovery code" : "signed in with two-factor",
  });
  redirect(user.mustChangePassword ? "/account" : homeFor(user.role));
}

/** Ends the session. The client then does a full page load so no previous state stays in memory. */
export async function logoutAction(): Promise<void> {
  const user = await getCurrentUser();
  await destroySession();
  (await cookies()).delete(MFA_COOKIE);
  if (user) {
    await audit({
      actorId: user.id,
      action: "session.logout",
      entityType: "session",
      entityId: user.id,
      summary: "signed out",
    });
  }
}

const passwordSchema = z.object({
  current: z.string().min(1, "Enter your current password."),
  next: z.string(),
  confirm: z.string(),
});

export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = passwordSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { current, next, confirm } = parsed.data;
  if (next !== confirm) return fail("The new passwords do not match.");
  const problem = passwordProblem(next);
  if (problem) return fail(problem);
  if (next === current) return fail("Choose a password you have not used here before.");

  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  if (!row || !(await verifyPassword(current, row.passwordHash))) {
    return fail("Your current password is not correct.");
  }

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), mustChangePassword: false, passwordSetAt: new Date() })
    .where(eq(users.id, user.id));
  // Sign out everywhere, then start a fresh session on this device.
  await destroyAllSessions(user.id);
  await createSession(user.id);
  await audit({
    actorId: user.id,
    action: "user.password_change",
    entityType: "user",
    entityId: user.id,
    summary: "changed their password",
  });
  redirect(homeFor(user.role));
}

// Invitations --------------------------------------------------------------------

const newPasswordSchema = z.object({ token: z.string().min(1), password: z.string(), confirm: z.string() });

/** An invited person chooses their password. The link works once and for 72 hours. */
export async function acceptInviteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = newPasswordSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail("This invitation link is not complete. Open it again from the email.");
  const { token, password, confirm } = parsed.data;
  if (!(await withinLimit(`invite:${await callerKey()}`, 20, 600_000))) return fail("Too many attempts. Wait a few minutes and try again.");
  if (password !== confirm) return fail("The two passwords do not match.");
  const problem = passwordProblem(password);
  if (problem) return fail(problem);

  const passwordHash = await hashPassword(password);
  const result = await db.transaction(async (tx): Promise<{ error: string } | { userId: string; role: typeof users.$inferSelect.role }> => {
    const invite = await findToken(token, "invite", tx);
    if (!invite) return { error: "This invitation has expired or was already used. Ask whoever invited you to send a new one." };
    const [user] = await tx.select().from(users).where(eq(users.id, invite.userId)).limit(1);
    if (!user || !user.isActive) return { error: "This account is no longer active. Ask whoever invited you for help." };
    if (!(await consumeToken(invite.id, tx))) return { error: "This invitation was already used." };
    await tx
      .update(users)
      .set({ passwordHash, passwordSetAt: new Date(), mustChangePassword: false, failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));
    await audit({ actorId: user.id, action: "user.invite_accept", entityType: "user", entityId: user.id, summary: "accepted their invitation and chose a password" }, tx);
    return { userId: user.id, role: user.role };
  });
  if ("error" in result) return fail(result.error);
  await createSession(result.userId);
  // Roles that require two-factor sign-in are taken to set it up before anything else.
  redirect(homeFor(result.role));
}

// Password reset -----------------------------------------------------------------

const RESET_SENT = "If that address has an account, an email with a reset link is on its way. The link works for one hour.";

/** Emails a reset link. The reply is the same whether or not the address has an account. */
export async function requestPasswordResetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.object({ email: zEmail }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const caller = await callerKey();
  if (!(await withinLimit(`reset:${caller}`, 5, 900_000))) return fail("Too many requests. Wait a few minutes and try again.");
  const [user] = await db.select().from(users).where(eq(users.email, parsed.data.email)).limit(1);
  // One link per address every two minutes, so the form cannot be used to flood someone's inbox.
  if (user && user.isActive && user.passwordSetAt && (await withinLimit(`reset-user:${user.id}`, 1, 120_000))) {
    const origin = await appOrigin();
    await db.transaction(async (tx) => {
      const token = await issueToken({ userId: user.id, kind: "reset" }, tx);
      const brand = await emailBrand(origin, tx);
      await queueEmail(
        {
          ...passwordResetEmail(brand, { name: user.name, link: `${brand.appUrl}/reset/${token}`, minutes: RESET_MINUTES }),
          to: user.email,
          toName: user.name,
          template: "password_reset",
          entityType: "user",
          entityId: user.id,
          userId: user.id,
        },
        tx,
      );
      await audit({ actorId: user.id, action: "user.password_reset_request", entityType: "user", entityId: user.id, summary: "asked for a password reset link" }, tx);
    });
  }
  return { ok: RESET_SENT };
}

/** Sets a new password from a reset link and signs the person out everywhere. */
export async function resetPasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = newPasswordSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail("This reset link is not complete. Open it again from the email.");
  const { token, password, confirm } = parsed.data;
  if (!(await withinLimit(`reset-use:${await callerKey()}`, 20, 600_000))) return fail("Too many attempts. Wait a few minutes and try again.");
  if (password !== confirm) return fail("The two passwords do not match.");
  const problem = passwordProblem(password);
  if (problem) return fail(problem);

  const passwordHash = await hashPassword(password);
  const result = await db.transaction(async (tx): Promise<{ error: string } | { userId: string }> => {
    const reset = await findToken(token, "reset", tx);
    if (!reset) return { error: "This reset link has expired or was already used. Ask for a new one from the sign-in page." };
    const [user] = await tx.select({ id: users.id, isActive: users.isActive }).from(users).where(eq(users.id, reset.userId)).limit(1);
    if (!user || !user.isActive) return { error: "This account is no longer active." };
    if (!(await consumeToken(reset.id, tx))) return { error: "This reset link was already used." };
    await tx
      .update(users)
      .set({ passwordHash, passwordSetAt: new Date(), mustChangePassword: false, failedLogins: 0, lockedUntil: null })
      .where(eq(users.id, user.id));
    await audit({ actorId: user.id, action: "user.password_reset", entityType: "user", entityId: user.id, summary: "reset their password with an emailed link" }, tx);
    return { userId: user.id };
  });
  if ("error" in result) return fail(result.error);
  // Every device is signed out; the person signs in again with the new password.
  await destroyAllSessions(result.userId);
  redirect("/login?reset=1");
}
