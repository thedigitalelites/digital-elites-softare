import { describe, expect, it } from "vitest";
import {
  assignableRoles,
  canEditTimeEntry,
  canManageUser,
  canUseFinance,
  canUseQuotes,
  canUseSales,
  canViewProject,
  isAdmin,
  isStaff,
  type Actor,
} from "./access";

const owner: Actor = { id: "o", role: "owner", clientId: null };
const admin: Actor = { id: "a", role: "admin", clientId: null };
const member: Actor = { id: "m", role: "member", clientId: null };
const client: Actor = { id: "c", role: "client", clientId: "client-1" };

const shared = { clientId: "client-1", clientVisible: true, archivedAt: null };

describe("roles", () => {
  it("separates staff from client users", () => {
    expect([owner, admin, member].every((a) => isStaff(a.role))).toBe(true);
    expect(isStaff(client.role)).toBe(false);
    expect(isAdmin(owner.role) && isAdmin(admin.role)).toBe(true);
    expect(isAdmin(member.role) || isAdmin(client.role)).toBe(false);
  });
});

describe("canViewProject", () => {
  it("lets staff see every project, including unshared and archived ones", () => {
    expect(canViewProject(member, { clientId: null, clientVisible: false, archivedAt: new Date() })).toBe(true);
  });

  it("lets a client user see only shared, unarchived projects of their own client", () => {
    expect(canViewProject(client, shared)).toBe(true);
    expect(canViewProject(client, { ...shared, clientVisible: false })).toBe(false);
    expect(canViewProject(client, { ...shared, clientId: "client-2" })).toBe(false);
    expect(canViewProject(client, { ...shared, clientId: null })).toBe(false);
    expect(canViewProject(client, { ...shared, archivedAt: new Date() })).toBe(false);
  });

  it("denies a client user that is not linked to a client", () => {
    expect(canViewProject({ id: "x", role: "client", clientId: null }, { ...shared, clientId: null })).toBe(false);
  });
});

describe("canEditTimeEntry", () => {
  it("allows own entries, and any entry for admins", () => {
    expect(canEditTimeEntry(member, { userId: "m" })).toBe(true);
    expect(canEditTimeEntry(member, { userId: "a" })).toBe(false);
    expect(canEditTimeEntry(admin, { userId: "m" })).toBe(true);
    expect(canEditTimeEntry(client, { userId: "c" })).toBe(false);
  });
});

describe("user management", () => {
  it("limits which roles each role can hand out", () => {
    expect(assignableRoles(owner)).toEqual(["admin", "member", "client"]);
    expect(assignableRoles(admin)).toEqual(["member", "client"]);
    expect(assignableRoles(member)).toEqual([]);
    expect(assignableRoles(client)).toEqual([]);
  });

  it("never lets anyone manage themselves or an owner", () => {
    expect(canManageUser(owner, { id: "o", role: "owner" })).toBe(false);
    expect(canManageUser(admin, { id: "a", role: "admin" })).toBe(false);
    expect(canManageUser(admin, { id: "o", role: "owner" })).toBe(false);
    expect(canManageUser(owner, { id: "o2", role: "owner" })).toBe(false);
  });

  it("lets owners manage admins, and admins manage only members and client users", () => {
    expect(canManageUser(owner, { id: "a", role: "admin" })).toBe(true);
    expect(canManageUser(owner, { id: "m", role: "member" })).toBe(true);
    expect(canManageUser(admin, { id: "a2", role: "admin" })).toBe(false);
    expect(canManageUser(admin, { id: "m", role: "member" })).toBe(true);
    expect(canManageUser(admin, { id: "c", role: "client" })).toBe(true);
    expect(canManageUser(member, { id: "c", role: "client" })).toBe(false);
  });
});

describe("canUseSales", () => {
  it("is always on for owners and admins", () => {
    expect(canUseSales({ role: "owner" })).toBe(true);
    expect(canUseSales({ role: "admin", salesAccess: false })).toBe(true);
  });

  it("is opt-in for members", () => {
    expect(canUseSales({ role: "member" })).toBe(false);
    expect(canUseSales({ role: "member", salesAccess: false })).toBe(false);
    expect(canUseSales({ role: "member", salesAccess: true })).toBe(true);
  });

  it("is never on for client users, even if the flag is set", () => {
    expect(canUseSales({ role: "client", salesAccess: true })).toBe(false);
  });
});

describe("canUseFinance and canUseQuotes", () => {
  it("gives owners and admins Finance, and members only when granted", () => {
    expect(canUseFinance({ role: "owner" })).toBe(true);
    expect(canUseFinance({ role: "admin" })).toBe(true);
    expect(canUseFinance({ role: "member" })).toBe(false);
    expect(canUseFinance({ role: "member", financeAccess: true })).toBe(true);
    expect(canUseFinance({ role: "client", financeAccess: true })).toBe(false);
  });

  it("opens quotes to either Sales or Finance, and to nobody else", () => {
    expect(canUseQuotes({ role: "member", salesAccess: true })).toBe(true);
    expect(canUseQuotes({ role: "member", financeAccess: true })).toBe(true);
    expect(canUseQuotes({ role: "member" })).toBe(false);
    expect(canUseQuotes({ role: "client", salesAccess: true, financeAccess: true })).toBe(false);
  });
});
