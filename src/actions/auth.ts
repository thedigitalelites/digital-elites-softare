"use server";

import { eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { users, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import {
  createSession,
  destroyAllSessions,
  destroySession,
  getCurrentUser,
  homeFor,
  requireUser,
} from "@/lib/auth";
import { isUniqueViolation } from "@/lib/db-errors";
import { fail, firstIssue, formValues, zEmail, zName, type FormState } from "@/lib/forms";
import { isValidTimeZone } from "@/lib/format";
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from "@/lib/password";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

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
      const [owner] = await tx
        .insert(users)
        .values({ email, name, passwordHash, role: "owner" })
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
  redirect("/");
}

const loginSchema = z.object({ email: zEmail, password: z.string().min(1, "Enter your password.") });

const LOGIN_FAILED =
  "That email and password do not match. After several failed attempts an account is locked for 15 minutes.";

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { email, password } = parsed.data;

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const now = new Date();
  const locked = Boolean(user?.lockedUntil && user.lockedUntil > now);
  // Always run one comparison so timing does not reveal whether the account exists.
  const matches = await verifyPassword(password, user?.passwordHash ?? (await dummyHash()));

  if (!user || locked || !matches || !user.isActive) {
    if (user && !locked && !matches) {
      const failedLogins = user.failedLogins + 1;
      await db
        .update(users)
        .set({
          failedLogins: failedLogins >= MAX_FAILED_LOGINS ? 0 : failedLogins,
          lockedUntil:
            failedLogins >= MAX_FAILED_LOGINS ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null,
        })
        .where(eq(users.id, user.id));
    }
    return fail(LOGIN_FAILED);
  }

  await db
    .update(users)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: now })
    .where(eq(users.id, user.id));
  await createSession(user.id);
  await audit({
    actorId: user.id,
    action: "session.login",
    entityType: "session",
    entityId: user.id,
    summary: "signed in",
  });
  redirect(user.mustChangePassword ? "/account" : homeFor(user.role));
}

/** Ends the session. The client then does a full page load so no previous state stays in memory. */
export async function logoutAction(): Promise<void> {
  const user = await getCurrentUser();
  await destroySession();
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
    .set({ passwordHash: await hashPassword(next), mustChangePassword: false })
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
