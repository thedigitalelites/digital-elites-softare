import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db/client";
import { roles, sessions, users, type Role } from "@/db/schema";
import { can, isStaff } from "./access";
import { permissionsOf, requiresTwoFactor, type Action, type Area, type Permissions } from "./permissions";

export const SESSION_COOKIE = "tde_session";
const SESSION_DAYS = 30;

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  /** The kind of the person's role: owner, admin, member or client. */
  role: Role;
  roleId: string;
  roleName: string;
  clientId: string | null;
  permissions: Permissions;
  mustChangePassword: boolean;
  twoFactorOn: boolean;
  /** True when the role requires two-factor sign-in and it has not been set up yet. */
  mustSetUpTwoFactor: boolean;
  /** The person's own time zone, or null to use the workspace's. */
  timezone: string | null;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function cookieSecure(): boolean {
  if (process.env.SESSION_COOKIE_SECURE === "false") return false;
  return process.env.NODE_ENV === "production";
}

/** Creates a session row and sets the cookie. Call only from a Server Action. */
export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    expires: expiresAt,
  });
}

/** Deletes the current session row and clears the cookie. Call only from a Server Action. */
export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  jar.delete(SESSION_COOKIE);
}

/** Ends every session a user has, e.g. after a password change or deactivation. */
export async function destroyAllSessions(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

/**
 * The signed-in user with what their role allows, or null. Deduplicated per
 * request, so layouts, pages and data functions can all call it without extra
 * queries. Permissions are read on every request, so a role change takes
 * effect on the person's next click.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      clientId: users.clientId,
      mustChangePassword: users.mustChangePassword,
      totpEnabledAt: users.totpEnabledAt,
      timezone: users.timezone,
      roleId: roles.id,
      roleKey: roles.key,
      roleName: roles.name,
      kind: roles.kind,
      stored: roles.permissions,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        // Expiry is compared in the database. Reading the clock here would run during
        // prefetch prerenders, where Next.js does not allow time-dependent values.
        sql`${sessions.expiresAt} > now()`,
        eq(users.isActive, true),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const permissions = permissionsOf({ key: row.roleKey, kind: row.kind, permissions: row.stored });
  const twoFactorOn = row.totpEnabledAt !== null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.kind,
    roleId: row.roleId,
    roleName: row.roleName,
    clientId: row.clientId,
    permissions,
    mustChangePassword: row.mustChangePassword,
    twoFactorOn,
    mustSetUpTwoFactor: !twoFactorOn && requiresTwoFactor({ role: row.kind, permissions }),
    timezone: row.timezone,
  };
});

/** Any signed-in user. Redirects to the login page otherwise. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** False while the person still has to choose a password or set up two-factor sign-in. */
export function isReady(user: SessionUser): boolean {
  return !user.mustChangePassword && !user.mustSetUpTwoFactor;
}

function finishAccountSteps(user: SessionUser): void {
  if (user.mustChangePassword) redirect("/account");
  if (user.mustSetUpTwoFactor) redirect("/account/two-factor");
}

/** A team member. Client users are sent to their portal. */
export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  finishAccountSteps(user);
  if (!isStaff(user.role)) redirect("/portal");
  return user;
}

/**
 * A team member whose role allows the action in the area. Anyone else gets a
 * 404, so pages and data they may not use do not reveal themselves.
 */
export async function requireCan(area: Area, action: Action = "view"): Promise<SessionUser> {
  const user = await requireStaff();
  if (!can(user, area, action)) notFound();
  return user;
}

/** A team member allowed at least one of the listed things. */
export async function requireAnyCan(options: [Area, Action?][]): Promise<SessionUser> {
  const user = await requireStaff();
  if (!options.some(([area, action]) => can(user, area, action ?? "view"))) notFound();
  return user;
}

/** A client-portal user. Team members are sent to the main app. */
export async function requireClientUser(): Promise<SessionUser & { clientId: string }> {
  const user = await requireUser();
  finishAccountSteps(user);
  if (isStaff(user.role)) redirect("/");
  if (!user.clientId) notFound();
  return user as SessionUser & { clientId: string };
}

export function homeFor(role: Role): string {
  return isStaff(role) ? "/" : "/portal";
}
