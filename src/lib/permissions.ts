/**
 * Roles and permissions. Pure data and functions, so the rules can be
 * unit-tested and used on both sides of a server action.
 *
 * A role grants actions per area. Built-in roles are defined here, in code,
 * and are the single source of truth for what they allow; the database row
 * for a built-in role holds only its key and name. Custom roles are copies
 * whose grants are stored in the database.
 */
import type { Role as Kind } from "@/db/schema";

export const ACTIONS = ["view", "create", "edit", "delete", "approve", "export"] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_LABEL: Record<Action, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
  approve: "Approve",
  export: "Export",
};

export const AREAS = [
  "settings",
  "audit",
  "projects",
  "contacts",
  "deals",
  "quotes",
  "clients",
  "invoices",
  "expenses",
  "finance_reports",
  "employees",
  "pay",
  "leave",
] as const;
export type Area = (typeof AREAS)[number];

type AreaInfo = {
  label: string;
  /** What the area covers, shown in the role editor. */
  covers: string;
  /** The actions that mean something in this area. */
  actions: readonly Action[];
  /**
   * "optional": the area has money fields that a role may or may not see.
   * "always": every record in the area is a money record, so viewing means seeing amounts.
   * "none": no money fields.
   */
  money: "optional" | "always" | "none";
};

export const AREA: Record<Area, AreaInfo> = {
  settings: {
    label: "Settings, roles and team",
    covers: "Workspace settings, the team, roles, email, and the Sales, Finance and People settings.",
    actions: ["view", "edit"],
    money: "none",
  },
  audit: { label: "Audit log", covers: "The record of every change and sign-in.", actions: ["view"], money: "none" },
  projects: {
    label: "Projects and tasks",
    covers: "Projects, lists, tasks, comments and time tracking. Editing includes logging time.",
    actions: ["view", "create", "edit", "delete"],
    money: "none",
  },
  contacts: {
    label: "Contacts and companies",
    covers: "Contacts, prospects and the leads inbox. Creating includes CSV import.",
    actions: ["view", "create", "edit", "delete", "export"],
    money: "none",
  },
  deals: {
    label: "Deals and pipeline",
    covers: "The pipeline, deals, follow-ups and sales reports. Money here is deal values and forecasts.",
    actions: ["view", "create", "edit", "delete", "export"],
    money: "optional",
  },
  quotes: {
    label: "Quotes",
    covers: "Quotes and their line prices.",
    actions: ["view", "create", "edit", "delete"],
    money: "always",
  },
  clients: {
    label: "Client record",
    covers: "Client accounts and their details. Money here is contract values on the client's projects.",
    actions: ["view", "create", "edit", "delete"],
    money: "optional",
  },
  invoices: {
    label: "Invoices and payments",
    covers: "Invoices, payments and billing details.",
    actions: ["view", "create", "edit", "delete", "export"],
    money: "always",
  },
  expenses: {
    label: "Expenses",
    covers: "Everyone's expense claims. People always see and submit their own without this.",
    actions: ["view", "approve", "delete", "export"],
    money: "always",
  },
  finance_reports: {
    label: "Finance reports",
    covers: "Who owes what, income by month, profit by project and expenses by category.",
    actions: ["view", "export"],
    money: "always",
  },
  employees: {
    label: "Employee records",
    covers: "Everyone's employment details, private contact details, HR notes and checklists. People always see their own record without this.",
    actions: ["view", "edit", "export"],
    money: "none",
  },
  pay: {
    label: "Pay",
    covers: "Everyone's pay records and hourly cost. People always see their own pay without this.",
    actions: ["view", "edit", "export"],
    money: "always",
  },
  leave: {
    label: "Leave and attendance",
    covers: "Everyone's leave and attendance. People always see their own, and managers decide their team's leave, without this.",
    actions: ["view", "edit", "approve", "export"],
    money: "none",
  },
};

export type Grant = { actions: Action[]; money?: boolean };
export type Permissions = Partial<Record<Area, Grant>>;

/** What `can` needs to know about a person. `role` is the kind of role: owner, admin, member or client. */
export type Grantee = { role: Kind; permissions?: Permissions | null };

/**
 * Whether the person may do the action in the area. Owners may do everything.
 * Client users never hold team permissions; what they see in the portal is
 * decided by `clientCan`.
 */
export function can(who: Grantee, area: Area, action: Action = "view"): boolean {
  if (who.role === "client") return false;
  if (!AREA[area].actions.includes(action)) return false;
  if (who.role === "owner") return true;
  return who.permissions?.[area]?.actions.includes(action) ?? false;
}

/** Whether money fields in the area are returned to the person at all. */
export function seesMoney(who: Grantee, area: Area): boolean {
  if (!can(who, area, "view")) return false;
  if (who.role === "owner") return true;
  if (AREA[area].money === "always") return true;
  if (AREA[area].money === "none") return false;
  return who.permissions?.[area]?.money === true;
}

/** What a client user's role opens in the portal. Only invoices are optional today. */
export function clientCan(who: Grantee, area: "invoices"): boolean {
  return who.role === "client" && (who.permissions?.[area]?.actions.includes("view") ?? false);
}

/**
 * Whether the two-factor requirement is in force. It always is, unless the
 * environment says TWO_FACTOR_REQUIRED=false: a switch for demo previews with
 * made-up data, where nobody should need an authenticator app to look around.
 * People can still turn two-factor on for themselves when it is off.
 */
export const twoFactorEnforced = (value: string | undefined = process.env.TWO_FACTOR_REQUIRED): boolean => value?.trim().toLowerCase() !== "false";

/**
 * Two-factor sign-in is required for owners, admins, and anyone whose role
 * reaches Finance records (invoices, everyone's expenses, finance reports, pay)
 * or People records (employee records, pay, everyone's leave).
 */
export function requiresTwoFactor(who: Grantee, enforced: boolean = twoFactorEnforced()): boolean {
  if (!enforced) return false;
  if (who.role === "owner" || who.role === "admin") return true;
  if (who.role === "client") return false;
  return (["invoices", "expenses", "finance_reports", "pay", "employees", "leave"] as const).some((area) => can(who, area, "view"));
}

/**
 * Cleans grants that came from a form or the database: unknown areas and
 * actions are dropped, an action needs "view", and the money flag is kept
 * only where it is a choice. Changing settings stays with admin roles.
 */
export function sanitizePermissions(input: unknown, kind: Kind): Permissions {
  const out: Permissions = {};
  if (!input || typeof input !== "object" || kind === "owner") return out;
  const source = input as Record<string, unknown>;
  for (const area of AREAS) {
    const raw = source[area];
    if (!raw || typeof raw !== "object") continue;
    const rawActions = (raw as { actions?: unknown }).actions;
    const wanted = Array.isArray(rawActions) ? rawActions : [];
    let actions = AREA[area].actions.filter((a) => wanted.includes(a));
    if (!actions.includes("view")) continue;
    if (kind === "client") {
      if (area !== "invoices") continue;
      actions = ["view"];
    } else if (kind !== "admin" && area === "settings") {
      // Changing settings and roles is how access is handed out, so it stays with admin roles.
      actions = ["view"];
    }
    const grant: Grant = { actions: [...actions] };
    if (AREA[area].money === "optional" && kind !== "client") grant.money = (raw as { money?: unknown }).money === true;
    out[area] = grant;
  }
  return out;
}

// Built-in roles ---------------------------------------------------------------

const full = (area: Area, money?: boolean): Grant => ({ actions: [...AREA[area].actions], ...(AREA[area].money === "optional" ? { money: money === true } : {}) });
const some = (area: Area, actions: Action[], money?: boolean): Grant => ({
  actions: AREA[area].actions.filter((a) => actions.includes(a)),
  ...(AREA[area].money === "optional" ? { money: money === true } : {}),
});
const edit = (area: Area, money?: boolean): Grant => some(area, ["view", "create", "edit"], money);
const view = (area: Area, money?: boolean): Grant => some(area, ["view"], money);

export type BuiltInRole = {
  key: string;
  name: string;
  kind: Kind;
  description: string;
  permissions: Permissions;
};

/**
 * The roles from section 11 of the specification, for the areas that exist
 * in the app today. Where the specification limits a role to its own or
 * assigned records, the note on the role says what happens until record-level
 * scope is built.
 */
export const BUILT_IN_ROLES: BuiltInRole[] = [
  {
    key: "owner",
    name: "Owner",
    kind: "owner",
    description: "Everything, including roles, pay and the audit log.",
    permissions: Object.fromEntries(AREAS.map((a) => [a, full(a, true)])) as Permissions,
  },
  {
    key: "admin",
    name: "Admin",
    kind: "admin",
    description: "Runs the workspace. No access to pay; views finance reports and the audit log.",
    permissions: {
      settings: full("settings"),
      audit: view("audit"),
      projects: full("projects"),
      contacts: full("contacts"),
      deals: full("deals", true),
      quotes: full("quotes"),
      clients: full("clients", true),
      invoices: full("invoices"),
      expenses: full("expenses"),
      finance_reports: view("finance_reports"),
      employees: some("employees", ["view", "edit"]),
      leave: some("leave", ["view", "edit"]),
    },
  },
  {
    key: "ops",
    name: "Ops / Finance / HR",
    kind: "member",
    description: "Finance and HR work in full. Views projects, sales and settings.",
    permissions: {
      settings: view("settings"),
      audit: view("audit"),
      projects: view("projects"),
      contacts: view("contacts"),
      deals: view("deals", true),
      quotes: edit("quotes"),
      clients: edit("clients", true),
      invoices: full("invoices"),
      expenses: full("expenses"),
      finance_reports: full("finance_reports"),
      employees: full("employees"),
      pay: full("pay"),
      leave: full("leave"),
    },
  },
  {
    key: "accountant",
    name: "External accountant",
    kind: "member",
    description: "Views clients, invoices, expenses, finance reports and pay. Can export pay.",
    permissions: {
      clients: view("clients", true),
      invoices: view("invoices"),
      expenses: view("expenses"),
      finance_reports: view("finance_reports"),
      pay: some("pay", ["view", "export"]),
    },
  },
  {
    key: "sales_lead",
    name: "Sales lead",
    kind: "member",
    description: "Sales in full, with deal values. Edits client records, views projects and invoices.",
    permissions: {
      projects: view("projects"),
      contacts: full("contacts"),
      deals: full("deals", true),
      quotes: full("quotes"),
      clients: edit("clients", true),
      invoices: view("invoices"),
    },
  },
  {
    key: "sales_rep",
    name: "Sales rep",
    kind: "member",
    description: "Works contacts, deals and quotes, with deal values. Views client records without money. No projects.",
    permissions: {
      contacts: edit("contacts"),
      deals: edit("deals", true),
      quotes: edit("quotes"),
      clients: view("clients", false),
    },
  },
  {
    key: "delivery_lead",
    name: "Delivery lead",
    kind: "member",
    description: "Projects and tasks in full. Views contacts, clients and the pipeline without money.",
    permissions: {
      projects: full("projects"),
      contacts: view("contacts"),
      deals: view("deals", false),
      clients: view("clients", false),
    },
  },
  {
    key: "delivery_member",
    name: "Delivery member",
    kind: "member",
    description: "Works on projects and tasks. Views clients without money.",
    // The specification gives this role its assigned contacts only. Until a role can be
    // limited to assigned records, it gets no contacts rather than everyone's contacts and leads.
    permissions: {
      projects: edit("projects"),
      clients: view("clients", false),
    },
  },
  {
    key: "freelancer",
    name: "Freelancer",
    kind: "member",
    description: "Own expenses only for now. Access to a single project arrives with record-level scope.",
    permissions: {},
  },
  {
    key: "client_admin",
    name: "Client admin",
    kind: "client",
    description: "Portal user who sees shared projects and the invoices issued to their company.",
    permissions: { invoices: { actions: ["view"] } },
  },
  {
    key: "client_member",
    name: "Client member",
    kind: "client",
    description: "Portal user who sees shared projects only.",
    permissions: {},
  },
];

const BY_KEY = new Map(BUILT_IN_ROLES.map((r) => [r.key, r]));

export function builtInRole(key: string | null | undefined): BuiltInRole | undefined {
  return key ? BY_KEY.get(key) : undefined;
}

/** The grants a role row gives: code for built-in roles, the stored and cleaned grants for custom ones. */
export function permissionsOf(role: { key: string | null; kind: Kind; permissions: unknown }): Permissions {
  const builtIn = builtInRole(role.key);
  if (builtIn) return builtIn.permissions;
  return sanitizePermissions(role.permissions, role.kind);
}

/** One line per change between two sets of grants, for the audit log. */
export function describePermissionChanges(before: Permissions, after: Permissions): string[] {
  const lines: string[] = [];
  for (const area of AREAS) {
    const a = new Set(before[area]?.actions ?? []);
    const b = new Set(after[area]?.actions ?? []);
    const added = [...b].filter((x) => !a.has(x));
    const removed = [...a].filter((x) => !b.has(x));
    if (added.length) lines.push(`${AREA[area].label}: added ${added.join(", ")}`);
    if (removed.length) lines.push(`${AREA[area].label}: removed ${removed.join(", ")}`);
    if (AREA[area].money === "optional" && b.has("view") && a.has("view") && (before[area]?.money === true) !== (after[area]?.money === true)) {
      lines.push(`${AREA[area].label}: ${after[area]?.money ? "can now see money" : "can no longer see money"}`);
    }
  }
  return lines;
}

/** A short summary of what a role opens, for lists: "Projects and tasks, Contacts and companies +3". */
export function summarizePermissions(permissions: Permissions, limit = 3): string {
  const labels = AREAS.filter((a) => permissions[a]?.actions.includes("view")).map((a) => AREA[a].label);
  if (labels.length === 0) return "Own records only";
  return labels.length <= limit ? labels.join(", ") : `${labels.slice(0, limit).join(", ")} +${labels.length - limit}`;
}
