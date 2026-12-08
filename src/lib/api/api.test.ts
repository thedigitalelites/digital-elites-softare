import { describe, expect, it } from "vitest";
import { builtInRole, can, seesMoney } from "../permissions";
import { dealOut, invoiceOut, projectOut, taskOut } from "./serialize";
import {
  ALL_SCOPES,
  bearerToken,
  cleanScopes,
  decodeCursor,
  effectivePermissions,
  encodeCursor,
  hashApiToken,
  kindOfToken,
  newToken,
  pageSize,
  paginate,
  rateHeaders,
  rateLimitPerMinute,
  rateWindow,
  scopeFor,
} from "./tokens";

const roleOf = (key: string) => {
  const role = builtInRole(key);
  if (!role) throw new Error(`no role ${key}`);
  return { kind: role.kind, permissions: role.permissions };
};
/** The caller the data layer sees: never "owner", so only the narrowed grants count. */
const caller = (key: string, scopes: string[]) => {
  const role = roleOf(key);
  return { role: role.kind === "member" ? ("member" as const) : ("admin" as const), permissions: effectivePermissions(role, scopes) };
};

describe("API tokens", () => {
  it("come in two kinds, and only the hash is kept", () => {
    const personal = newToken("personal");
    const service = newToken("service");
    expect(personal.token).toMatch(/^tde_pat_[A-Za-z0-9_-]{43}$/);
    expect(service.token).toMatch(/^tde_svc_[A-Za-z0-9_-]{43}$/);
    expect(personal.hash).toBe(hashApiToken(personal.token));
    expect(personal.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(personal.hint).not.toContain(personal.token.slice(14, 40));
    expect(kindOfToken(service.token)).toBe("service");
    expect(kindOfToken(personal.token)).toBe("personal");
  });

  it("are read only from a well-formed bearer header", () => {
    const { token } = newToken("service");
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken(`bearer   ${token}`)).toBe(token);
    for (const bad of [null, "", token, `Basic ${token}`, "Bearer abc", `Bearer ${token}x`, `Bearer tde_xyz_${"a".repeat(43)}`]) expect(bearerToken(bad), String(bad)).toBeNull();
  });
});

describe("scopes", () => {
  it("keep only real scopes, and write brings read", () => {
    expect(cleanScopes(["projects:write", "nonsense", "finance:write", 7])).toEqual(["projects:read", "projects:write"]);
    expect(cleanScopes("projects:read")).toEqual([]);
    expect(ALL_SCOPES).not.toContain("finance:write");
    expect(ALL_SCOPES).not.toContain("people:write");
  });

  it("map permission checks to scopes, and offer nothing for areas outside the API", () => {
    expect(scopeFor("projects", "view")).toBe("projects:read");
    expect(scopeFor("projects", "create")).toBe("projects:write");
    expect(scopeFor("contacts", "create")).toBe("sales:write");
    expect(scopeFor("deals", "export")).toBe("sales:read");
    expect(scopeFor("invoices", "create")).toBeNull();
    for (const area of ["settings", "audit", "pay", "employees", "leave", "expenses", "finance_reports", "quotes"] as const) expect(scopeFor(area, "view"), area).toBeNull();
  });
});

describe("what a token may do: its role and its scopes together", () => {
  it("never exceeds the scopes, even for the owner", () => {
    const owner = { role: "admin" as const, permissions: effectivePermissions({ kind: "owner", permissions: {} }, ["projects:read"]) };
    expect(can(owner, "projects", "view")).toBe(true);
    expect(can(owner, "projects", "create")).toBe(false);
    expect(can(owner, "deals", "view")).toBe(false);
    expect(can(owner, "invoices", "view")).toBe(false);
    expect(can(owner, "settings", "view")).toBe(false);
    expect(can(owner, "pay", "view")).toBe(false);
  });

  it("never exceeds the role, whatever scopes are ticked", () => {
    const rep = caller("sales_rep", [...ALL_SCOPES]);
    expect(can(rep, "deals", "view")).toBe(true);
    expect(can(rep, "invoices", "view")).toBe(false);
    expect(can(rep, "settings", "view")).toBe(false);
    const member = caller("delivery_member", [...ALL_SCOPES]);
    expect(can(member, "projects", "edit")).toBe(true);
    expect(can(member, "deals", "view")).toBe(false);
    expect(can(member, "contacts", "view")).toBe(false);
  });

  it("carries the role's money rule: no scope can add it", () => {
    const admin = caller("admin", [...ALL_SCOPES]);
    expect(seesMoney(admin, "deals")).toBe(true);
    const member = caller("delivery_member", [...ALL_SCOPES]);
    expect(seesMoney(member, "clients")).toBe(false);
    const readOnlyOwner = { role: "admin" as const, permissions: effectivePermissions({ kind: "owner", permissions: {} }, ["sales:read"]) };
    expect(seesMoney(readOnlyOwner, "deals")).toBe(true);
    expect(seesMoney(readOnlyOwner, "invoices")).toBe(false);
  });

  it("gives a client role nothing", () => {
    expect(effectivePermissions({ kind: "client", permissions: { invoices: { actions: ["view"] } } }, [...ALL_SCOPES])).toEqual({});
  });

  it("drops write actions when only read is ticked", () => {
    const admin = caller("admin", ["projects:read", "sales:read"]);
    expect(can(admin, "projects", "view")).toBe(true);
    expect(can(admin, "projects", "edit")).toBe(false);
    expect(can(admin, "contacts", "create")).toBe(false);
  });
});

describe("rate limits and pages", () => {
  it("counts in one-minute windows", () => {
    const window = rateWindow(new Date("2026-12-09T10:00:42.500Z"));
    expect(window.start.toISOString()).toBe("2026-12-09T10:00:00.000Z");
    expect(window.resetSeconds).toBe(18);
    expect(rateWindow(new Date("2026-12-09T10:00:59.999Z")).resetSeconds).toBe(1);
  });

  it("reads the limit from the environment, within reason", () => {
    expect(rateLimitPerMinute(undefined)).toBe(120);
    expect(rateLimitPerMinute("30")).toBe(30);
    for (const bad of ["0", "-5", "abc", "1.5", "9999999"]) expect(rateLimitPerMinute(bad), bad).toBe(120);
  });

  it("reports the limit in headers", () => {
    expect(rateHeaders(120, 5, 30)).toEqual({ "X-RateLimit-Limit": "120", "X-RateLimit-Remaining": "115", "X-RateLimit-Reset": "30" });
    expect(rateHeaders(120, 500, 30)["X-RateLimit-Remaining"]).toBe("0");
  });

  it("pages through a list with an opaque cursor", () => {
    const rows = Array.from({ length: 5 }, (_, i) => i);
    const first = paginate(rows, 0, 2);
    expect(first.data).toEqual([0, 1]);
    const second = paginate(rows, decodeCursor(first.next_cursor), 2);
    expect(second.data).toEqual([2, 3]);
    const last = paginate(rows, decodeCursor(second.next_cursor), 2);
    expect(last).toEqual({ data: [4], next_cursor: null });
    expect(decodeCursor(encodeCursor(40))).toBe(40);
    for (const bad of [null, "", "!!!", encodeCursor(-1), "bm90LWEtbnVtYmVy"]) expect(decodeCursor(bad), String(bad)).toBe(0);
  });

  it("keeps page sizes within limits", () => {
    expect(pageSize(null)).toBe(50);
    expect(pageSize("10")).toBe(10);
    expect(pageSize("100000")).toBe(200);
    for (const bad of ["0", "-1", "abc", "2.5"]) expect(pageSize(bad), bad).toBe(50);
  });
});

describe("records in the API", () => {
  const deal = { id: "d1", number: 7, title: "Website redesign", amount: 1250050, status: "open", stageName: "Proposal", expectedCloseDate: "2026-12-31", closedAt: null, createdAt: new Date("2026-12-01T00:00:00Z"), source: "Referral", lostReason: "", clientId: "c1", clientName: "Maple Dental Studio", ownerId: "u1", ownerName: "Tomas Lind", projectId: null, customValues: { f2: "150000", f1: "SEO" } };
  const custom = { defs: [{ id: "f1", label: "Service", type: "select" as const, options: ["SEO"] }, { id: "f2", label: "Retainer", type: "money" as const, options: [] }] };

  it("includes the deal value for callers who see money", () => {
    const out = dealOut(deal, true, { ...custom, seesMoney: true });
    expect(out).toMatchObject({ ref: "D-7", value: "12500.50", stage: "Proposal", company: { id: "c1", name: "Maple Dental Studio" }, custom_fields: { Service: "SEO", Retainer: "1500.00" } });
  });

  it("has no money keys at all for callers who do not: absent, not null or zero", () => {
    const out = dealOut({ ...deal, amount: null }, false, { ...custom, seesMoney: false });
    expect("value" in out).toBe(false);
    expect(out.custom_fields).toEqual({ Service: "SEO" });
    expect(JSON.stringify(out)).not.toMatch(/value|12500|1500|Retainer/);
  });

  it("includes a project's agreed fee and rate only with money", () => {
    const row = { id: "p1", name: "Website", key: "WEB", status: "active", dueDate: null, clientId: null, clientName: null, archivedAt: null };
    const extra = { description: "", startDate: null, leadId: null, budgetMinutes: 600, contractValue: 1200000, hourlyRate: 9000, customValues: {} };
    expect(projectOut(row, extra, true)).toMatchObject({ contract_value: "12000.00", hourly_rate: "90.00", budget_minutes: 600 });
    const without = projectOut(row, extra, false);
    expect("contract_value" in without || "hourly_rate" in without).toBe(false);
    expect(JSON.stringify(without)).not.toMatch(/12000|90\.00/);
  });

  it("writes tasks and invoices in the documented shape", () => {
    const task = taskOut({ id: "t1", projectId: "p1", ref: "WEB-12", title: "Homepage copy", status: "In review", statusCategory: "in_progress", priority: "high", startDate: null, dueDate: "2026-12-10", estimateMinutes: 90, done: false, assignees: [{ id: "u1", name: "Aisha Bello" }] });
    expect(task).toEqual({ id: "t1", ref: "WEB-12", project_id: "p1", title: "Homepage copy", status: "In review", status_category: "in_progress", done: false, priority: "high", start_date: null, due_date: "2026-12-10", estimate_minutes: 90, assignees: [{ id: "u1", name: "Aisha Bello" }] });
    const invoice = invoiceOut({ id: "i1", number: 42, status: "sent", clientId: "c1", clientName: "Maple", projectId: null, projectName: null, issueDate: "2026-12-01", dueDate: "2026-12-15", subtotal: 400000, taxAmount: 80000, total: 480000, amountPaid: 100000, createdAt: new Date("2026-12-01T00:00:00Z") }, (n) => `INV-${String(n).padStart(4, "0")}`, "USD");
    expect(invoice).toMatchObject({ number: "INV-0042", total: "4800.00", amount_paid: "1000.00", balance: "3800.00", currency: "USD", project: null });
  });
});
