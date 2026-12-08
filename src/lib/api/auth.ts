import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { apiTokens, rateWindows, roles, users } from "@/db/schema";
import type { SessionUser } from "../auth";
import type { OpActor } from "../ops/tasks";
import { permissionsOf } from "../permissions";
import { bearerToken, effectivePermissions, hashApiToken, rateLimitPerMinute, rateWindow } from "./tokens";

/** Stands in for "no person" where a read function wants an id. It matches no user. */
const NOBODY = "00000000-0000-0000-0000-000000000000";

export type ApiCaller = {
  token: { id: string; name: string; kind: "personal" | "service"; scopes: string[] };
  /**
   * The caller in the shape the data layer reads. Its kind of role is never
   * "owner", so every check goes through the grants, which are already cut
   * down to the token's scopes.
   */
  user: SessionUser;
  /** Who changes are recorded against: the person for a personal token, nobody (with the token's name) for a service token. */
  actor: OpActor;
  rate: { limit: number; used: number; resetSeconds: number };
};

export type AuthFailure = { status: 401 | 429; code: string; message: string; rate?: ApiCaller["rate"] };

/** Works out who is calling from the Authorization header, and counts the call against the token's rate limit. */
export async function authenticate(request: Request): Promise<ApiCaller | AuthFailure> {
  const raw = bearerToken(request.headers.get("authorization"));
  const denied: AuthFailure = { status: 401, code: "unauthorized", message: "Send a valid API token in the Authorization header: Bearer <token>." };
  if (!raw) return denied;
  const [row] = await db
    .select({
      token: apiTokens,
      userName: users.name,
      userEmail: users.email,
      userActive: users.isActive,
      userRoleId: users.roleId,
      userClientId: users.clientId,
      userTimezone: users.timezone,
    })
    .from(apiTokens)
    .leftJoin(users, eq(apiTokens.userId, users.id))
    .where(and(eq(apiTokens.tokenHash, hashApiToken(raw)), sql`${apiTokens.revokedAt} is null`, sql`(${apiTokens.expiresAt} is null or ${apiTokens.expiresAt} > now())`))
    .limit(1);
  if (!row) return denied;
  const { token } = row;
  const personal = token.kind === "personal";
  // A personal token stops working the moment its owner is deactivated; its powers follow the owner's current role.
  if (personal && (!token.userId || !row.userActive || row.userClientId)) return denied;
  const roleId = personal ? row.userRoleId : token.roleId;
  if (!roleId) return denied;
  const [role] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
  if (!role || role.kind === "client") return denied;

  const limit = rateLimitPerMinute();
  const window = rateWindow(new Date());
  const [counted] = await db
    .insert(rateWindows)
    .values({ key: `api:${token.id}`, windowStart: window.start, count: 1 })
    .onConflictDoUpdate({ target: [rateWindows.key, rateWindows.windowStart], set: { count: sql`${rateWindows.count} + 1` } })
    .returning({ count: rateWindows.count });
  const rate = { limit, used: counted?.count ?? 1, resetSeconds: window.resetSeconds };
  if (rate.used > limit) {
    return { status: 429, code: "rate_limited", message: `This token is limited to ${limit} requests a minute. Try again in ${window.resetSeconds} seconds.`, rate };
  }
  await db
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(and(eq(apiTokens.id, token.id), sql`(${apiTokens.lastUsedAt} is null or ${apiTokens.lastUsedAt} < now() - interval '1 minute')`));

  const permissions = effectivePermissions({ kind: role.kind, permissions: permissionsOf(role) }, token.scopes);
  const name = personal ? (row.userName ?? "") : `API token: ${token.name}`;
  return {
    token: { id: token.id, name: token.name, kind: personal ? "personal" : "service", scopes: token.scopes },
    user: {
      id: personal && token.userId ? token.userId : NOBODY,
      name,
      email: personal ? (row.userEmail ?? "") : "",
      // Never "owner": see ApiCaller.user.
      role: role.kind === "member" ? "member" : "admin",
      roleId: role.id,
      roleName: role.name,
      clientId: null,
      permissions,
      mustChangePassword: false,
      twoFactorOn: true,
      mustSetUpTwoFactor: false,
      timezone: personal ? row.userTimezone : null,
    },
    actor: { id: personal ? token.userId : null, name },
    rate,
  };
}
