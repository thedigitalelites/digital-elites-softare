import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  AREA,
  AREAS,
  BUILT_IN_ROLES,
  builtInRole,
  can,
  clientCan,
  describePermissionChanges,
  permissionsOf,
  requiresTwoFactor,
  twoFactorEnforced,
  sanitizePermissions,
  seesMoney,
  summarizePermissions,
  type Grantee,
} from "./permissions";

const as = (key: string): Grantee => {
  const role = builtInRole(key)!;
  return { role: role.kind, permissions: role.permissions };
};

describe("built-in roles", () => {
  it("defines the eleven roles of the specification, each once", () => {
    expect(BUILT_IN_ROLES.map((r) => r.key)).toEqual([
      "owner", "admin", "ops", "accountant", "sales_lead", "sales_rep", "delivery_lead", "delivery_member", "freelancer", "client_admin", "client_member",
    ]);
  });

  it("only grants actions that exist in each area, and always with view", () => {
    for (const role of BUILT_IN_ROLES) {
      for (const area of AREAS) {
        const grant = role.permissions[area];
        if (!grant) continue;
        expect(grant.actions).toContain("view");
        for (const action of grant.actions) expect(AREA[area].actions, `${role.key} ${area}`).toContain(action);
      }
    }
  });

  it("lets the owner do everything", () => {
    for (const area of AREAS) for (const action of AREA[area].actions) expect(can({ role: "owner" }, area, action)).toBe(true);
    expect(seesMoney({ role: "owner" }, "deals")).toBe(true);
  });

  it("keeps pay away from the admin, as the specification's table does", () => {
    expect(can(as("admin"), "pay")).toBe(false);
    expect(can(as("admin"), "settings", "edit")).toBe(true);
    expect(can(as("admin"), "finance_reports", "view")).toBe(true);
    expect(can(as("admin"), "finance_reports", "export")).toBe(false);
    expect(can(as("admin"), "leave", "approve")).toBe(false);
  });

  it("gives Ops full finance and HR but only a view of settings, projects and sales", () => {
    const ops = as("ops");
    expect(can(ops, "invoices", "delete")).toBe(true);
    expect(can(ops, "pay", "edit")).toBe(true);
    expect(can(ops, "leave", "approve")).toBe(true);
    expect(can(ops, "settings")).toBe(true);
    expect(can(ops, "settings", "edit")).toBe(false);
    expect(can(ops, "projects", "edit")).toBe(false);
    expect(can(ops, "deals", "edit")).toBe(false);
  });

  it("limits the external accountant to viewing finance, with pay export", () => {
    const acc = as("accountant");
    expect(can(acc, "invoices")).toBe(true);
    expect(can(acc, "invoices", "edit")).toBe(false);
    expect(can(acc, "pay", "export")).toBe(true);
    expect(can(acc, "pay", "edit")).toBe(false);
    expect(can(acc, "projects")).toBe(false);
    expect(can(acc, "deals")).toBe(false);
  });

  it("gives the sales rep deals with money but no projects, no invoices and no delete", () => {
    const rep = as("sales_rep");
    expect(can(rep, "deals", "edit")).toBe(true);
    expect(can(rep, "deals", "delete")).toBe(false);
    expect(can(rep, "deals", "export")).toBe(false);
    expect(can(rep, "projects")).toBe(false);
    expect(can(rep, "invoices")).toBe(false);
    expect(can(rep, "settings")).toBe(false);
  });

  it("keeps the delivery member out of sales until access can be limited to assigned records", () => {
    const member = as("delivery_member");
    expect(can(member, "projects", "edit")).toBe(true);
    expect(can(member, "projects", "delete")).toBe(false);
    expect(can(member, "clients")).toBe(true);
    expect(can(member, "contacts")).toBe(false);
    expect(can(member, "deals")).toBe(false);
    expect(can(member, "invoices")).toBe(false);
  });

  it("never gives client roles a team permission", () => {
    for (const area of AREAS) for (const action of ACTIONS) expect(can(as("client_admin"), area, action)).toBe(false);
    expect(clientCan(as("client_admin"), "invoices")).toBe(true);
    expect(clientCan(as("client_member"), "invoices")).toBe(false);
    expect(clientCan(as("sales_lead"), "invoices")).toBe(false);
  });
});

describe("seeing money", () => {
  it("follows the dollar marks in the specification's table", () => {
    expect(seesMoney(as("sales_rep"), "deals")).toBe(true);
    expect(seesMoney(as("sales_rep"), "clients")).toBe(false);
    expect(seesMoney(as("delivery_lead"), "deals")).toBe(false);
    expect(seesMoney(as("delivery_member"), "clients")).toBe(false);
    expect(seesMoney(as("sales_lead"), "clients")).toBe(true);
    expect(seesMoney(as("ops"), "deals")).toBe(true);
  });

  it("is never true without view", () => {
    expect(seesMoney({ role: "member", permissions: { deals: { actions: [], money: true } } }, "deals")).toBe(false);
    expect(seesMoney(as("delivery_member"), "deals")).toBe(false);
    expect(seesMoney(as("client_admin"), "invoices")).toBe(false);
  });

  it("always goes with view in areas that are money by nature", () => {
    expect(seesMoney(as("accountant"), "invoices")).toBe(true);
    expect(seesMoney(as("ops"), "pay")).toBe(true);
    expect(seesMoney({ role: "member", permissions: { invoices: { actions: ["view"], money: false } } }, "invoices")).toBe(true);
  });

  it("is never true in areas without money fields", () => {
    expect(seesMoney(as("admin"), "projects")).toBe(false);
  });
});

describe("two-factor requirement", () => {
  it("is required for owner, admin and roles reaching Finance or People records", () => {
    for (const key of ["owner", "admin", "ops", "accountant", "sales_lead"]) expect(requiresTwoFactor(as(key)), key).toBe(true);
  });

  it("is optional for the others", () => {
    for (const key of ["sales_rep", "delivery_lead", "delivery_member", "freelancer", "client_admin", "client_member"]) expect(requiresTwoFactor(as(key)), key).toBe(false);
  });

  it("is in force unless the environment switches it off with exactly false", () => {
    expect(twoFactorEnforced(undefined)).toBe(true);
    expect(twoFactorEnforced("")).toBe(true);
    expect(twoFactorEnforced("true")).toBe(true);
    expect(twoFactorEnforced("0")).toBe(true);
    expect(twoFactorEnforced("false")).toBe(false);
    expect(twoFactorEnforced(" False ")).toBe(false);
  });

  it("is required of nobody when it is switched off, for a demo preview", () => {
    for (const key of ["owner", "admin", "ops", "accountant"]) expect(requiresTwoFactor(as(key), false), key).toBe(false);
    expect(requiresTwoFactor(as("owner"), true)).toBe(true);
  });

  it("becomes required when a custom role gains a Finance or People area", () => {
    expect(requiresTwoFactor({ role: "member", permissions: { projects: { actions: ["view"] } } })).toBe(false);
    expect(requiresTwoFactor({ role: "member", permissions: { expenses: { actions: ["view"] } } })).toBe(true);
    expect(requiresTwoFactor({ role: "member", permissions: { leave: { actions: ["view"] } } })).toBe(true);
  });
});

describe("cleaning stored and submitted permissions", () => {
  it("drops unknown areas and actions, and actions an area does not have", () => {
    const clean = sanitizePermissions({ projects: { actions: ["view", "edit", "approve", "fly"] }, moon: { actions: ["view"] } }, "member");
    expect(clean).toEqual({ projects: { actions: ["view", "edit"] } });
  });

  it("drops an area when view is missing", () => {
    expect(sanitizePermissions({ deals: { actions: ["edit", "delete"], money: true } }, "member")).toEqual({});
  });

  it("keeps the money flag only where it is a choice", () => {
    const clean = sanitizePermissions({ deals: { actions: ["view"], money: true }, invoices: { actions: ["view"], money: true }, projects: { actions: ["view"], money: true } }, "member");
    expect(clean.deals).toEqual({ actions: ["view"], money: true });
    expect(clean.invoices).toEqual({ actions: ["view"] });
    expect(clean.projects).toEqual({ actions: ["view"] });
  });

  it("never lets a team role that is not an admin role change settings", () => {
    expect(sanitizePermissions({ settings: { actions: ["view", "edit"] } }, "member")).toEqual({ settings: { actions: ["view"] } });
    expect(sanitizePermissions({ settings: { actions: ["view", "edit"] } }, "admin")).toEqual({ settings: { actions: ["view", "edit"] } });
  });

  it("limits client roles to seeing their invoices", () => {
    expect(sanitizePermissions({ invoices: { actions: ["view", "edit"] }, projects: { actions: ["view"] }, deals: { actions: ["view"], money: true } }, "client")).toEqual({ invoices: { actions: ["view"] } });
  });

  it("returns nothing for junk", () => {
    expect(sanitizePermissions(null, "member")).toEqual({});
    expect(sanitizePermissions("all", "member")).toEqual({});
    expect(sanitizePermissions({ projects: "yes" }, "member")).toEqual({});
  });

  it("reads built-in roles from code and custom roles from what is stored", () => {
    expect(permissionsOf({ key: "sales_rep", kind: "member", permissions: { pay: { actions: ["view"] } } })).toBe(builtInRole("sales_rep")!.permissions);
    expect(permissionsOf({ key: null, kind: "member", permissions: { pay: { actions: ["view", "nonsense"] } } })).toEqual({ pay: { actions: ["view"] } });
  });
});

describe("describing changes", () => {
  it("lists added and removed actions and money changes per area", () => {
    const before = { deals: { actions: ["view" as const, "edit" as const], money: true }, projects: { actions: ["view" as const] } };
    const after = { deals: { actions: ["view" as const], money: false }, invoices: { actions: ["view" as const] } };
    expect(describePermissionChanges(before, after)).toEqual([
      "Projects and tasks: removed view",
      "Deals and pipeline: removed edit",
      "Deals and pipeline: can no longer see money",
      "Invoices and payments: added view",
    ]);
  });

  it("says nothing when nothing changed", () => {
    const same = builtInRole("ops")!.permissions;
    expect(describePermissionChanges(same, same)).toEqual([]);
  });

  it("summarises what a role opens", () => {
    expect(summarizePermissions({})).toBe("Own records only");
    expect(summarizePermissions(builtInRole("delivery_member")!.permissions)).toBe("Projects and tasks, Client record");
    expect(summarizePermissions(builtInRole("ops")!.permissions)).toMatch(/\+\d+$/);
  });
});
