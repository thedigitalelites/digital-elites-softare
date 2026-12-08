/**
 * Permission rules. Pure functions, so they can be unit-tested and used on
 * both sides of a server action: once to decide what to show, once to enforce.
 * What each role allows is in ./permissions.
 */
import type { Role } from "@/db/schema";
import { can, clientCan, seesMoney, type Permissions } from "./permissions";

export { can, clientCan, seesMoney };

/** `role` is the kind of the person's role: owner, admin, member or client. */
export type Actor = { id: string; role: Role; clientId: string | null; permissions?: Permissions | null };
type Who = Pick<Actor, "role" | "permissions">;

export const isStaff = (role: Role): boolean => role !== "client";
export const isAdmin = (role: Role): boolean => role === "owner" || role === "admin";

/** Anything in Sales: the pipeline or the contact lists. */
export function canUseSales(actor: Who): boolean {
  return can(actor, "deals") || can(actor, "contacts");
}

/**
 * Prospects are companies that exist only because of the pipeline, so they
 * follow the pipeline: without a view of deals they are not listed, found by
 * search or opened.
 */
export function seesProspects(actor: Who): boolean {
  return can(actor, "deals");
}

/** Invoices and payments. */
export function canUseFinance(actor: Who): boolean {
  return can(actor, "invoices");
}

export function canUseQuotes(actor: Who): boolean {
  return can(actor, "quotes");
}

/** HR work on employee records. Pay and everyone's leave are separate areas. */
export function canUsePeople(actor: Who): boolean {
  return can(actor, "employees");
}

type ProjectAccess = { clientId: string | null; clientVisible: boolean; archivedAt: Date | null };

/**
 * Team members see projects when their role opens Projects and tasks. A client
 * user sees a project only when it belongs to their own client account, has
 * been shared, and is not archived.
 */
export function canViewProject(actor: Actor, project: ProjectAccess): boolean {
  if (isStaff(actor.role)) return can(actor, "projects");
  return (
    actor.clientId !== null &&
    project.clientId === actor.clientId &&
    project.clientVisible &&
    project.archivedAt === null
  );
}

/** People edit their own time. Those who may delete in Projects can correct anyone's. */
export function canEditTimeEntry(actor: Actor, entry: { userId: string }): boolean {
  if (!can(actor, "projects", "edit")) return false;
  return entry.userId === actor.id || can(actor, "projects", "delete");
}

/**
 * Handing out a role needs permission to change settings. The Owner role is
 * never handed out, and only an owner can make someone an admin.
 */
export function canAssignRole(actor: Who, role: { kind: Role }): boolean {
  if (!can(actor, "settings", "edit")) return false;
  if (role.kind === "owner") return false;
  if (role.kind === "admin") return actor.role === "owner";
  return true;
}

/**
 * Owners manage everyone except themselves and other owners (so a workspace
 * always keeps an owner). Others who may change settings manage members and
 * client users only.
 */
export function canManageUser(actor: Actor, target: { id: string; role: Role }): boolean {
  if (actor.id === target.id) return false;
  if (!can(actor, "settings", "edit")) return false;
  if (actor.role === "owner") return target.role !== "owner";
  return target.role === "member" || target.role === "client";
}

/**
 * Custom roles are changed by people who may change settings. Admin roles are
 * changed by owners only, and nobody changes the role they hold themselves.
 */
export function canEditRole(actor: Who & { roleId?: string }, role: { id: string; key: string | null; kind: Role }): boolean {
  if (role.key !== null) return false;
  if (!can(actor, "settings", "edit")) return false;
  if (role.kind === "owner") return false;
  if (role.kind === "admin" && actor.role !== "owner") return false;
  return actor.roleId !== role.id;
}

/** For read functions: refuses when the person's role does not allow the action in the area. */
export function assertCan(actor: Who, area: Parameters<typeof can>[1], action: Parameters<typeof can>[2] = "view"): void {
  if (!can(actor, area, action)) throw new Error(`This role does not allow that (${area}: ${action}).`);
}
