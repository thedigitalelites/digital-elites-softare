/**
 * What automations can see and act on: the kinds of record, their fields, and
 * the events that happen to them. Pure data, shared by the builder screen, the
 * engine, outgoing webhooks and the API.
 */
import type { Area } from "../permissions";

export type FieldKind = "text" | "number" | "money" | "date" | "choice" | "boolean";

export type FieldInfo = {
  label: string;
  kind: FieldKind;
  /** Fixed choices. Fields whose choices are set up per workspace (task status, deal stage) leave this out. */
  options?: readonly { value: string; label: string }[];
  /** True when an "update a field" step may set it. */
  settable?: boolean;
  /** Money fields name the permission area whose "see money" decides who may read them. */
  money?: Area;
};

export const ENTITY_KEYS = ["task", "project", "client", "contact", "lead", "deal", "invoice", "expense"] as const;
export type EntityKey = (typeof ENTITY_KEYS)[number];
export const isEntityKey = (value: unknown): value is EntityKey => typeof value === "string" && (ENTITY_KEYS as readonly string[]).includes(value);

export type ModuleName = "projects" | "sales" | "finance" | "general";
export const MODULE_LABEL: Record<ModuleName, string> = { projects: "Projects", sales: "Sales", finance: "Finance", general: "General" };
export const isModuleName = (value: unknown): value is ModuleName => typeof value === "string" && value in MODULE_LABEL;

type EntityInfo = {
  label: string;
  plural: string;
  module: Exclude<ModuleName, "general">;
  /** The field a "status changed" trigger watches. */
  statusField: string;
  /** Other records loaded with this one, so conditions and merge fields can use them. */
  related: readonly EntityKey[];
  fields: Record<string, FieldInfo>;
};

const choice = (...values: [string, string][]) => values.map(([value, label]) => ({ value, label }));

const PRIORITIES = choice(["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]);
const YES_NO = choice(["yes", "Yes"], ["no", "No"]);

export const ENTITIES: Record<EntityKey, EntityInfo> = {
  task: {
    label: "Task",
    plural: "Tasks",
    module: "projects",
    statusField: "status",
    related: ["project", "client"],
    fields: {
      ref: { label: "Number", kind: "text" },
      title: { label: "Name", kind: "text", settable: true },
      description: { label: "Description", kind: "text", settable: true },
      status: { label: "Status", kind: "text", settable: true },
      status_category: {
        label: "Stage of work",
        kind: "choice",
        options: choice(["todo", "Not started"], ["in_progress", "In progress"], ["done", "Done"]),
      },
      done: { label: "Done", kind: "boolean", options: YES_NO },
      priority: { label: "Priority", kind: "choice", options: PRIORITIES, settable: true },
      start_date: { label: "Start date", kind: "date", settable: true },
      due_date: { label: "Due date", kind: "date", settable: true },
      estimate_minutes: { label: "Estimate (minutes)", kind: "number" },
      list: { label: "List", kind: "text" },
      assignees: { label: "Assignees", kind: "text" },
      assignee_count: { label: "Number of assignees", kind: "number" },
      url: { label: "Link", kind: "text" },
    },
  },
  project: {
    label: "Project",
    plural: "Projects",
    module: "projects",
    statusField: "status",
    related: ["client"],
    fields: {
      name: { label: "Name", kind: "text", settable: true },
      key: { label: "Key", kind: "text" },
      description: { label: "Description", kind: "text", settable: true },
      status: {
        label: "Status",
        kind: "choice",
        options: choice(["planned", "Planned"], ["active", "Active"], ["on_hold", "On hold"], ["completed", "Completed"]),
        settable: true,
      },
      start_date: { label: "Start date", kind: "date", settable: true },
      due_date: { label: "Due date", kind: "date", settable: true },
      lead: { label: "Project lead", kind: "text" },
      contract_value: { label: "Agreed fee", kind: "money", money: "clients" },
      url: { label: "Link", kind: "text" },
    },
  },
  client: {
    label: "Client",
    plural: "Clients",
    module: "sales",
    statusField: "lifecycle",
    related: [],
    fields: {
      name: { label: "Name", kind: "text", settable: true },
      contact_name: { label: "Main contact", kind: "text", settable: true },
      contact_email: { label: "Contact email", kind: "text", settable: true },
      phone: { label: "Phone", kind: "text", settable: true },
      website: { label: "Website", kind: "text", settable: true },
      lifecycle: { label: "Prospect or client", kind: "choice", options: choice(["prospect", "Prospect"], ["client", "Client"]) },
      billing_email: { label: "Billing email", kind: "text" },
      url: { label: "Link", kind: "text" },
    },
  },
  contact: {
    label: "Contact",
    plural: "Contacts",
    module: "sales",
    statusField: "",
    related: ["client"],
    fields: {
      name: { label: "Name", kind: "text", settable: true },
      email: { label: "Email", kind: "text", settable: true },
      phone: { label: "Phone", kind: "text", settable: true },
      job_title: { label: "Job title", kind: "text", settable: true },
      owner: { label: "Owner", kind: "text" },
      url: { label: "Link", kind: "text" },
    },
  },
  lead: {
    label: "Lead",
    plural: "Leads",
    module: "sales",
    statusField: "status",
    related: [],
    fields: {
      name: { label: "Name", kind: "text", settable: true },
      email: { label: "Email", kind: "text", settable: true },
      phone: { label: "Phone", kind: "text", settable: true },
      company: { label: "Company", kind: "text", settable: true },
      source: { label: "Source", kind: "text", settable: true },
      message: { label: "Message", kind: "text" },
      status: {
        label: "Status",
        kind: "choice",
        options: choice(["new", "New"], ["working", "Working"], ["converted", "Converted"], ["disqualified", "Disqualified"]),
        settable: true,
      },
      owner: { label: "Owner", kind: "text" },
      url: { label: "Link", kind: "text" },
    },
  },
  deal: {
    label: "Deal",
    plural: "Deals",
    module: "sales",
    statusField: "stage",
    related: ["client", "contact", "project"],
    fields: {
      ref: { label: "Number", kind: "text" },
      title: { label: "Name", kind: "text", settable: true },
      stage: { label: "Stage", kind: "text", settable: true },
      status: { label: "Open, won or lost", kind: "choice", options: choice(["open", "Open"], ["won", "Won"], ["lost", "Lost"]) },
      value: { label: "Value", kind: "money", money: "deals" },
      expected_close_date: { label: "Expected close date", kind: "date", settable: true },
      source: { label: "Source", kind: "text", settable: true },
      lost_reason: { label: "Reason lost", kind: "text" },
      owner: { label: "Owner", kind: "text" },
      url: { label: "Link", kind: "text" },
    },
  },
  invoice: {
    label: "Invoice",
    plural: "Invoices",
    module: "finance",
    statusField: "status",
    related: ["client", "project"],
    fields: {
      number: { label: "Number", kind: "text" },
      status: {
        label: "Status",
        kind: "choice",
        options: choice(["draft", "Draft"], ["sent", "Issued"], ["paid", "Paid"], ["void", "Void"]),
      },
      issue_date: { label: "Issue date", kind: "date" },
      due_date: { label: "Due date", kind: "date" },
      total: { label: "Total", kind: "money", money: "invoices" },
      amount_paid: { label: "Amount paid", kind: "money", money: "invoices" },
      balance: { label: "Balance owed", kind: "money", money: "invoices" },
      url: { label: "Link", kind: "text" },
    },
  },
  expense: {
    label: "Expense",
    plural: "Expenses",
    module: "finance",
    statusField: "status",
    related: ["project"],
    fields: {
      category: { label: "Category", kind: "text" },
      vendor: { label: "Paid to", kind: "text" },
      description: { label: "Description", kind: "text" },
      spent_on: { label: "Date spent", kind: "date" },
      amount: { label: "Amount", kind: "money", money: "expenses" },
      status: {
        label: "Status",
        kind: "choice",
        options: choice(["submitted", "Waiting"], ["approved", "Approved"], ["rejected", "Rejected"]),
      },
      submitted_by: { label: "Submitted by", kind: "text" },
      url: { label: "Link", kind: "text" },
    },
  },
};

/** "payment" is not a record people build rules on directly, but payment events carry these. */
export const PAYMENT_FIELDS: Record<string, FieldInfo> = {
  amount: { label: "Amount", kind: "money", money: "invoices" },
  paid_on: { label: "Date paid", kind: "date" },
  method: { label: "Method", kind: "text" },
  reference: { label: "Reference", kind: "text" },
};

export const dateFieldsOf = (entity: EntityKey): string[] =>
  Object.entries(ENTITIES[entity].fields)
    .filter(([, info]) => info.kind === "date")
    .map(([key]) => key);

/** The namespaces a rule on this record can read: its own, then the records loaded with it. */
export const namespacesOf = (entity: EntityKey): EntityKey[] => [entity, ...ENTITIES[entity].related];

/** Looks up "task.due_date" or "payment.amount". Custom fields ("task.cf_…") and payload paths have no entry. */
export function fieldInfo(path: string): FieldInfo | null {
  const dot = path.indexOf(".");
  if (dot < 1) return null;
  const ns = path.slice(0, dot);
  const key = path.slice(dot + 1);
  if (ns === "payment") return PAYMENT_FIELDS[key] ?? null;
  if (!isEntityKey(ns)) return null;
  return ENTITIES[ns].fields[key] ?? null;
}

// Events ---------------------------------------------------------------------------

type EventInfo = { label: string; module: Exclude<ModuleName, "general"> | "general"; entity: EntityKey | "payment" | "webhook" };

export const EVENT_TYPES = {
  "task.created": { label: "Task created", module: "projects", entity: "task" },
  "task.updated": { label: "Task changed", module: "projects", entity: "task" },
  "task.commented": { label: "Comment added to a task", module: "projects", entity: "task" },
  "task.deleted": { label: "Task deleted", module: "projects", entity: "project" },
  "list.completed": { label: "Every task in a list done", module: "projects", entity: "task" },
  "project.created": { label: "Project created", module: "projects", entity: "project" },
  "project.updated": { label: "Project changed", module: "projects", entity: "project" },
  "client.created": { label: "Client or prospect added", module: "sales", entity: "client" },
  "client.updated": { label: "Client changed", module: "sales", entity: "client" },
  "contact.created": { label: "Contact added", module: "sales", entity: "contact" },
  "contact.updated": { label: "Contact changed", module: "sales", entity: "contact" },
  "lead.created": { label: "Lead added", module: "sales", entity: "lead" },
  "lead.updated": { label: "Lead changed", module: "sales", entity: "lead" },
  "form.submitted": { label: "Enquiry form submitted", module: "sales", entity: "lead" },
  "deal.created": { label: "Deal created", module: "sales", entity: "deal" },
  "deal.updated": { label: "Deal changed", module: "sales", entity: "deal" },
  "deal.won": { label: "Deal won", module: "sales", entity: "deal" },
  "deal.lost": { label: "Deal lost", module: "sales", entity: "deal" },
  "invoice.created": { label: "Invoice drafted", module: "finance", entity: "invoice" },
  "invoice.updated": { label: "Invoice changed", module: "finance", entity: "invoice" },
  "invoice.issued": { label: "Invoice issued", module: "finance", entity: "invoice" },
  "payment.received": { label: "Payment received", module: "finance", entity: "payment" },
  "expense.created": { label: "Expense submitted", module: "finance", entity: "expense" },
  "expense.updated": { label: "Expense decided", module: "finance", entity: "expense" },
  "webhook.received": { label: "Incoming webhook received", module: "general", entity: "webhook" },
} as const satisfies Record<string, EventInfo>;

export type EventType = keyof typeof EVENT_TYPES;
export const EVENT_TYPE_KEYS = Object.keys(EVENT_TYPES) as EventType[];
export const isEventType = (value: unknown): value is EventType => typeof value === "string" && Object.prototype.hasOwnProperty.call(EVENT_TYPES, value);

/**
 * Which audit entries are also events. Anything not listed stays out of
 * automations, webhooks and the API feed: sign-ins, settings, roles and
 * everything about pay never become events.
 */
const FROM_AUDIT: Record<string, EventType[]> = {
  "task.create": ["task.created"],
  "task.update": ["task.updated"],
  "task.assign": ["task.updated"],
  "task.comment": ["task.commented"],
  "task.delete": ["task.deleted"],
  "project.create": ["project.created"],
  "project.update": ["project.updated"],
  "project.archive": ["project.updated"],
  "project.restore": ["project.updated"],
  "client.create": ["client.created"],
  "prospect.create": ["client.created"],
  "client.update": ["client.updated"],
  "client.billing": ["client.updated"],
  "client.archive": ["client.updated"],
  "client.restore": ["client.updated"],
  "prospect.promote": ["client.updated"],
  "contact.create": ["contact.created"],
  "contact.update": ["contact.updated"],
  "contact.archive": ["contact.updated"],
  "contact.restore": ["contact.updated"],
  "lead.create": ["lead.created"],
  "lead.enquiry": ["lead.created", "form.submitted"],
  "lead.update": ["lead.updated"],
  "lead.status": ["lead.updated"],
  "lead.disqualify": ["lead.updated"],
  "lead.convert": ["lead.updated"],
  "deal.create": ["deal.created"],
  "deal.update": ["deal.updated"],
  "deal.stage": ["deal.updated"],
  "deal.reopen": ["deal.updated"],
  "deal.won": ["deal.updated", "deal.won"],
  "deal.lost": ["deal.updated", "deal.lost"],
  "invoice.create": ["invoice.created"],
  "invoice.from_time": ["invoice.created"],
  "invoice.update": ["invoice.updated"],
  "invoice.issue": ["invoice.updated", "invoice.issued"],
  "invoice.void": ["invoice.updated"],
  "payment.record": ["payment.received"],
  "expense.submit": ["expense.created"],
  "expense.approved": ["expense.updated"],
  "expense.rejected": ["expense.updated"],
};

/** The events an audit entry gives rise to. Entries about more than one record ("import") give none. */
export function eventsForAudit(action: string, entityId: string): EventType[] {
  if (!/^[0-9a-f-]{36}$/i.test(entityId)) return [];
  return FROM_AUDIT[action] ?? [];
}
