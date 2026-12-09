import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db/client";
import { sessions, users, type Role } from "@/db/schema";
import { canUseFinance, canUsePeople, canUseQuotes, canUseSales, isAdmin, isStaff } from "./access";

export const SESSION_COOKIE = "tde_session";
const SESSION_DAYS = 30;

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  clientId: string | null;
  salesAccess: boolean;
  financeAccess: boolean;
  peopleAccess: boolean;
  mustChangePassword: boolean;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function cookieSecure(): boolean {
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
 * The signed-in user, or null. Deduplicated per request, so layouts, pages
 * and data functions can all call it without extra queries.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      clientId: users.clientId,
      salesAccess: users.salesAccess,
      financeAccess: users.financeAccess,
      peopleAccess: users.peopleAccess,
      mustChangePassword: users.mustChangePassword,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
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
  return rows[0] ?? null;
});

/** Any signed-in user. Redirects to the login page otherwise. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** A team member (owner, admin or member). Client users are sent to their portal. */
export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.mustChangePassword) redirect("/account");
  if (!isStaff(user.role)) redirect("/portal");
  return user;
}

/** An owner or admin. Anyone else gets a 404, so admin pages do not reveal themselves. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!isAdmin(user.role)) notFound();
  return user;
}

/**
 * Someone allowed into the Sales module. Anyone else gets a 404, so deal
 * values and prospects do not reveal themselves to the rest of the team.
 */
export async function requireSales(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!canUseSales(user)) notFound();
  return user;
}

/** Someone allowed into the Finance module. Anyone else gets a 404. */
export async function requireFinance(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!canUseFinance(user)) notFound();
  return user;
}

/** Someone with People access, for HR pages. Anyone else gets a 404. */
export async function requirePeople(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!canUsePeople(user)) notFound();
  return user;
}

/** Someone who can work with quotes: Sales or Finance access. */
export async function requireQuotes(): Promise<SessionUser> {
  const user = await requireStaff();
  if (!canUseQuotes(user)) notFound();
  return user;
}

/** A client-portal user. Team members are sent to the main app. */
export async function requireClientUser(): Promise<SessionUser & { clientId: string }> {
  const user = await requireUser();
  if (user.mustChangePassword) redirect("/account");
  if (isStaff(user.role)) redirect("/");
  if (!user.clientId) notFound();
  return user as SessionUser & { clientId: string };
}

export function homeFor(role: Role): string {
  return isStaff(role) ? "/" : "/portal";
}
