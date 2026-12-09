import { describe, expect, it } from "vitest";
import {
  canAssignRole,
  canEditRole,
  canEditTimeEntry,
  canManageUser,
  canUseFinance,
  canUsePeople,
  canUseQuotes,
  canUseSales,
  seesProspects,
  canViewProject,
  isAdmin,
  isStaff,
  type Actor,
} from "./access";
import { builtInRole } from "./permissions";

const perms = (key: string) => builtInRole(key)!.permissions;
const owner: Actor = { id: "o", role: "owner", clientId: null, permissions: perms("owner") };
const admin: Actor = { id: "a", role: "admin", clientId: null, permissions: perms("admin") };
const member: Actor = { id: "m", role: "member", clientId: null, permissions: perms("delivery_member") };
const lead: Actor = { id: "l", role: "member", clientId: null, permissions: perms("delivery_lead") };
const salesRep: Actor = { id: "s", role: "member", clientId: null, permissions: perms("sales_rep") };
const ops: Actor = { id: "p", role: "member", clientId: null, permissions: perms("ops") };
const client: Actor = { id: "c", role: "client", clientId: "client-1", permissions: perms("client_admin") };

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
  it("lets team roles that open Projects see every project, including unshared and archived ones", () => {
    expect(canViewProject(member, { clientId: null, clientVisible: false, archivedAt: new Date() })).toBe(true);
  });

  it("hides projects from team roles that do not open Projects", () => {
    expect(canViewProject(salesRep, { clientId: null, clientVisible: true, archivedAt: null })).toBe(false);
  });

  it("lets a client user see only shared, unarchived projects of their own client", () => {
    expect(canViewProject(client, shared)).toBe(true);
    expect(canViewProject(client, { ...shared, clientVisible: false })).toBe(false);
    expect(canViewProject(client, { ...shared, clientId: "client-2" })).toBe(false);
    expect(canViewProject(client, { ...shared, clientId: null })).toBe(false);
    expect(canViewProject(client, { ...shared, archivedAt: new Date() })).toBe(false);
  });

  it("denies a client user that is not linked to a client", () => {
    expect(canViewProject({ id: "x", role: "client", clientId: null, permissions: {} }, { ...shared, clientId: null })).toBe(false);
  });
});

describe("canEditTimeEntry", () => {
  it("allows own entries, and any entry for roles that may delete in Projects", () => {
    expect(canEditTimeEntry(member, { userId: "m" })).toBe(true);
    expect(canEditTimeEntry(member, { userId: "a" })).toBe(false);
    expect(canEditTimeEntry(admin, { userId: "m" })).toBe(true);
    expect(canEditTimeEntry(lead, { userId: "m" })).toBe(true);
    expect(canEditTimeEntry(client, { userId: "c" })).toBe(false);
  });

  it("refuses roles that only view Projects, even for their own entry", () => {
    expect(canEditTimeEntry(ops, { userId: "p" })).toBe(false);
  });
});

describe("user management", () => {
  it("lets only people who may change settings hand out roles, and only an owner make admins", () => {
    expect(canAssignRole(owner, { kind: "admin" })).toBe(true);
    expect(canAssignRole(owner, { kind: "member" })).toBe(true);
    expect(canAssignRole(admin, { kind: "member" })).toBe(true);
    expect(canAssignRole(admin, { kind: "client" })).toBe(true);
    expect(canAssignRole(admin, { kind: "admin" })).toBe(false);
    expect(canAssignRole(ops, { kind: "member" })).toBe(false);
    expect(canAssignRole(member, { kind: "client" })).toBe(false);
  });

  it("never hands out the Owner role", () => {
    expect(canAssignRole(owner, { kind: "owner" })).toBe(false);
    expect(canAssignRole(admin, { kind: "owner" })).toBe(false);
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

  it("gives nobody without settings permission any say over accounts, even with the admin kind", () => {
    expect(canManageUser({ id: "x", role: "admin", clientId: null, permissions: {} }, { id: "m", role: "member" })).toBe(false);
    expect(canManageUser(ops, { id: "m", role: "member" })).toBe(false);
  });
});

describe("editing roles", () => {
  const custom = { id: "r1", key: null, kind: "member" as const };
  it("never allows built-in roles to be changed", () => {
    expect(canEditRole({ ...owner, roleId: "x" }, { id: "r0", key: "sales_rep", kind: "member" })).toBe(false);
  });

  it("lets people who may change settings edit custom team roles, and only owners edit admin roles", () => {
    expect(canEditRole({ ...admin, roleId: "x" }, custom)).toBe(true);
    expect(canEditRole({ ...ops, roleId: "x" }, custom)).toBe(false);
    expect(canEditRole({ ...admin, roleId: "x" }, { id: "r2", key: null, kind: "admin" })).toBe(false);
    expect(canEditRole({ ...owner, roleId: "x" }, { id: "r2", key: null, kind: "admin" })).toBe(true);
  });

  it("stops anyone changing the role they hold themselves", () => {
    expect(canEditRole({ ...admin, roleId: "r2" }, { id: "r2", key: null, kind: "admin" })).toBe(false);
    expect(canEditRole({ role: "admin", permissions: perms("admin"), roleId: "r1" }, custom)).toBe(false);
  });
});

describe("module shortcuts", () => {
  it("opens Sales to roles with the pipeline or the contact lists", () => {
    expect(canUseSales(owner)).toBe(true);
    expect(canUseSales(admin)).toBe(true);
    expect(canUseSales(salesRep)).toBe(true);
    expect(canUseSales(member)).toBe(false);
    expect(canUseSales({ role: "member", permissions: { contacts: { actions: ["view"] } } })).toBe(true);
    expect(canUseSales({ role: "member", permissions: perms("freelancer") })).toBe(false);
    expect(canUseSales(client)).toBe(false);
  });

  it("opens Finance and quotes only to roles that hold them", () => {
    expect(canUseFinance(owner)).toBe(true);
    expect(canUseFinance(admin)).toBe(true);
    expect(canUseFinance(ops)).toBe(true);
    expect(canUseFinance(salesRep)).toBe(false);
    expect(canUseFinance(client)).toBe(false);
    expect(canUseQuotes(salesRep)).toBe(true);
    expect(canUseQuotes(member)).toBe(false);
  });

  it("keeps HR work on employee records to the roles that hold it", () => {
    expect(canUsePeople(owner)).toBe(true);
    expect(canUsePeople(admin)).toBe(true);
    expect(canUsePeople(ops)).toBe(true);
    expect(canUsePeople(lead)).toBe(false);
    expect(canUsePeople(client)).toBe(false);
  });
});

describe("prospects", () => {
  it("follow the pipeline: a view of deals is needed, contacts alone are not enough", () => {
    expect(seesProspects(owner)).toBe(true);
    expect(seesProspects(salesRep)).toBe(true);
    expect(seesProspects({ role: "member", permissions: perms("delivery_lead") })).toBe(true);
    expect(seesProspects(member)).toBe(false);
    expect(seesProspects({ role: "member", permissions: { contacts: { actions: ["view", "edit"] } } })).toBe(false);
    expect(seesProspects({ role: "member", permissions: perms("accountant") })).toBe(false);
    expect(seesProspects(client)).toBe(false);
  });
});
