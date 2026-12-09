/**
 * Finding people by what their role allows. Built-in roles keep their
 * permissions in code, so this cannot be a plain SQL filter: the roles are
 * read (there are only a handful) and tested here.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { roles, users } from "@/db/schema";
import { BUILT_IN_ROLES, builtInRole, permissionsOf, type Grantee } from "./permissions";

type Runner = Pick<typeof db, "select">;

/** Ids of the roles that pass the test. */
export async function roleIdsWhere(test: (role: Grantee) => boolean, runner: Runner = db): Promise<string[]> {
  const rows = await runner.select({ id: roles.id, key: roles.key, kind: roles.kind, permissions: roles.permissions }).from(roles);
  return rows.filter((r) => test({ role: r.kind, permissions: permissionsOf(r) })).map((r) => r.id);
}

/** Ids of the active people whose role passes the test. */
export async function activeUserIdsWhere(test: (role: Grantee) => boolean, runner: Runner = db): Promise<string[]> {
  const roleIds = await roleIdsWhere(test, runner);
  if (roleIds.length === 0) return [];
  const rows = await runner
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.roleId, roleIds)));
  return rows.map((r) => r.id);
}

/** Every role with the number of people who hold it. Built-in roles first, in the order of the specification. */
export async function listRoles() {
  const [rows, counts] = await Promise.all([
    db.select().from(roles).orderBy(roles.createdAt, roles.name),
    db.select({ roleId: users.roleId, n: sql<number>`count(*)::int` }).from(users).groupBy(users.roleId),
  ]);
  const byRole = new Map(counts.map((c) => [c.roleId, c.n]));
  const order = new Map(BUILT_IN_ROLES.map((r, i) => [r.key, i]));
  return rows
    .map((role) => {
      const builtIn = builtInRole(role.key);
      return {
        id: role.id,
        key: role.key,
        name: role.name,
        kind: role.kind,
        builtIn: role.key !== null,
        basedOn: role.basedOn,
        description: builtIn?.description ?? role.description,
        permissions: permissionsOf(role),
        people: byRole.get(role.id) ?? 0,
      };
    })
    .sort((a, b) => (order.get(a.key ?? "") ?? 99) - (order.get(b.key ?? "") ?? 99) || a.name.localeCompare(b.name));
}

export type RoleSummary = Awaited<ReturnType<typeof listRoles>>[number];

export async function getRole(id: string): Promise<RoleSummary | null> {
  return (await listRoles()).find((role) => role.id === id) ?? null;
}
