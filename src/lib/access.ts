/**
 * Permission rules. Pure functions, so they can be unit-tested and used on
 * both sides of a server action: once to decide what to show, once to enforce.
 */
import type { Role } from "@/db/schema";

export type Actor = { id: string; role: Role; clientId: string | null; salesAccess?: boolean; financeAccess?: boolean; peopleAccess?: boolean };

export const isStaff = (role: Role): boolean => role !== "client";
export const isAdmin = (role: Role): boolean => role === "owner" || role === "admin";

/**
 * Sales holds deal values and prospect details, so it is opt-in for members:
 * owners and admins always have it, a member needs it granted on the Team
 * page, and client users never do.
 */
export function canUseSales(actor: Pick<Actor, "role" | "salesAccess">): boolean {
  if (!isStaff(actor.role)) return false;
  return isAdmin(actor.role) || actor.salesAccess === true;
}

/**
 * Finance holds invoices, payments, cost rates and profit, so it is opt-in
 * for members in the same way as Sales.
 */
export function canUseFinance(actor: Pick<Actor, "role" | "financeAccess">): boolean {
  if (!isStaff(actor.role)) return false;
  return isAdmin(actor.role) || actor.financeAccess === true;
}

/** Quotes are written by sales people and billed by finance, so either access opens them. */
export function canUseQuotes(actor: Pick<Actor, "role" | "salesAccess" | "financeAccess">): boolean {
  return canUseSales(actor) || canUseFinance(actor);
}

/**
 * People access is for HR work: everyone's employment records, leave
 * decisions, attendance and pay. Owners and admins always have it.
 */
export function canUsePeople(actor: Pick<Actor, "role" | "peopleAccess">): boolean {
  if (!isStaff(actor.role)) return false;
  return isAdmin(actor.role) || actor.peopleAccess === true;
}

type ProjectAccess = { clientId: string | null; clientVisible: boolean; archivedAt: Date | null };

/**
 * Staff see every project. A client user sees a project only when it belongs
 * to their own client account, has been shared, and is not archived.
 */
export function canViewProject(actor: Actor, project: ProjectAccess): boolean {
  if (isStaff(actor.role)) return true;
  return (
    actor.clientId !== null &&
    project.clientId === actor.clientId &&
    project.clientVisible &&
    project.archivedAt === null
  );
}

/** People edit their own time. Admins can correct anyone's. */
export function canEditTimeEntry(actor: Actor, entry: { userId: string }): boolean {
  if (!isStaff(actor.role)) return false;
  return isAdmin(actor.role) || entry.userId === actor.id;
}

/** Roles the actor may hand out when creating or editing a user. */
export function assignableRoles(actor: Actor): Role[] {
  if (actor.role === "owner") return ["admin", "member", "client"];
  if (actor.role === "admin") return ["member", "client"];
  return [];
}

/**
 * Owners manage everyone except themselves (so a workspace always keeps an
 * owner). Admins manage members and client users only.
 */
export function canManageUser(actor: Actor, target: { id: string; role: Role }): boolean {
  if (actor.id === target.id) return false;
  if (actor.role === "owner") return target.role !== "owner";
  if (actor.role === "admin") return target.role === "member" || target.role === "client";
  return false;
}
