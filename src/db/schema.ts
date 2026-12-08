import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { Permissions } from "@/lib/permissions";

export const roleEnum = pgEnum("role", ["owner", "admin", "member", "client"]);
export const projectStatusEnum = pgEnum("project_status", [
  "planned",
  "active",
  "on_hold",
  "completed",
]);
export const statusCategoryEnum = pgEnum("status_category", ["todo", "in_progress", "done"]);
export const priorityEnum = pgEnum("priority", ["urgent", "high", "normal", "low"]);
export const clientLifecycleEnum = pgEnum("client_lifecycle", ["prospect", "client"]);
export const dealStatusEnum = pgEnum("deal_status", ["open", "won", "lost"]);
export const leadStatusEnum = pgEnum("lead_status", ["new", "working", "converted", "disqualified"]);
export const activityTypeEnum = pgEnum("activity_type", ["note", "call", "email", "meeting", "todo"]);
export const customFieldTypeEnum = pgEnum("custom_field_type", [
  "text",
  "number",
  "date",
  "select",
  "checkbox",
  "money",
  "multi_select",
  "person",
  "url",
  "file",
]);
export const customFieldEntityEnum = pgEnum("custom_field_entity", ["deal", "contact", "lead", "client", "project", "task", "employee"]);
export const quoteStatusEnum = pgEnum("quote_status", ["draft", "sent", "accepted", "declined"]);
export const invoiceStatusEnum = pgEnum("invoice_status", ["draft", "sent", "paid", "void"]);
export const expenseStatusEnum = pgEnum("expense_status", ["submitted", "approved", "rejected"]);
export const employmentTypeEnum = pgEnum("employment_type", ["full_time", "part_time", "contractor", "intern"]);
export const leaveStatusEnum = pgEnum("leave_status", ["pending", "approved", "rejected", "cancelled"]);
export const checklistKindEnum = pgEnum("checklist_kind", ["onboarding", "offboarding", "other"]);
export const payPeriodEnum = pgEnum("pay_period", ["hour", "month", "year"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Single-row table holding company-wide settings and branding. */
export const workspace = pgTable("workspace", {
  id: integer("id").primaryKey().default(1),
  name: text("name").notNull(),
  brandColor: text("brand_color").notNull().default("#04EA86"),
  logoUrl: text("logo_url"),
  currency: text("currency").notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  weekStartsOn: integer("week_starts_on").notNull().default(1),
  /** Last deal number handed out. Deals are numbered D-1, D-2 and so on. */
  dealSeq: integer("deal_seq").notNull().default(0),
  /** Off by default: the public enquiry form answers only when an admin turns it on. */
  leadFormEnabled: boolean("lead_form_enabled").notNull().default(false),
  // Finance. The legal details are printed on quotes and invoices.
  legalName: text("legal_name").notNull().default(""),
  address: text("address").notNull().default(""),
  taxId: text("tax_id").notNull().default(""),
  /** What the tax is called on documents: VAT, GST, Sales tax. */
  taxLabel: text("tax_label").notNull().default("Tax"),
  /** Default tax rate in basis points: 1750 is 17.5%. */
  defaultTaxBp: integer("default_tax_bp").notNull().default(0),
  paymentTermsDays: integer("payment_terms_days").notNull().default(14),
  invoicePrefix: text("invoice_prefix").notNull().default("INV-"),
  /** Last invoice number issued. Numbers are given out when an invoice is issued, so there are no gaps. */
  invoiceSeq: integer("invoice_seq").notNull().default(0),
  quotePrefix: text("quote_prefix").notNull().default("Q-"),
  quoteSeq: integer("quote_seq").notNull().default(0),
  /** Printed at the foot of every invoice: how to pay, bank details, thanks. */
  invoiceFooter: text("invoice_footer").notNull().default(""),
  /** Hourly rate in minor units, used to bill tracked time when a project has no rate of its own. */
  defaultHourlyRate: bigint("default_hourly_rate", { mode: "number" }).notNull().default(0),
  /** Days that are not working days, as weekday numbers where 0 is Sunday. Leave is not counted on them. */
  weekendDays: jsonb("weekend_days").$type<number[]>().notNull().default([0, 6]),
  // Email. The provider's API key lives in the environment, never here.
  /** Name people see as the sender, e.g. "The Digital Elites". Empty uses the workspace name. */
  emailFromName: text("email_from_name").notNull().default(""),
  /** Sender address for invites, notifications and documents (the transactional stream). */
  emailFromAddress: text("email_from_address").notNull().default(""),
  /** Sender address for campaigns and sequences (the marketing stream). Kept apart so one cannot hurt the other. */
  emailMarketingAddress: text("email_marketing_address").notNull().default(""),
  emailReplyTo: text("email_reply_to").notNull().default(""),
  /** The sending domain registered with the provider, its provider id and the DNS records to publish. */
  emailDomain: text("email_domain").notNull().default(""),
  emailDomainId: text("email_domain_id").notNull().default(""),
  emailDomainRecords: jsonb("email_domain_records").$type<DnsRecord[]>().notNull().default([]),
  emailDomainCheckedAt: timestamp("email_domain_checked_at", { withTimezone: true }),
  /** Largest file anyone may upload, in megabytes. */
  maxUploadMb: integer("max_upload_mb").notNull().default(100),
  createdAt: createdAt(),
});

/** A DNS record the sending domain needs, with the result of the last check. */
export type DnsRecord = {
  purpose: "SPF" | "DKIM" | "DMARC" | "Return path" | "Tracking";
  type: "TXT" | "MX" | "CNAME";
  /** Full host name, e.g. resend._domainkey.example.com */
  host: string;
  value: string;
  priority?: number;
  /** "ok", "missing" or "different", from the last check. Undefined before the first check. */
  status?: "ok" | "missing" | "different";
  found?: string;
};

/**
 * A role is a named set of permissions. Built-in roles have a key and take
 * their permissions from code (src/lib/permissions.ts); custom roles are
 * copies with their own grants stored here.
 */
export const roles = pgTable(
  "roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Set for built-in roles only: owner, admin, sales_rep and so on. */
    key: text("key").unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** The broad kind of account: decides the app or the portal, and who may manage whom. */
    kind: roleEnum("kind").notNull(),
    permissions: jsonb("permissions").$type<Permissions>().notNull().default({}),
    /** Key of the built-in role a custom role was copied from. */
    basedOn: text("based_on"),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("roles_name_unique").on(sql`lower(${t.name})`)],
);

export const clients = pgTable("clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  contactName: text("contact_name").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  website: text("website").notNull().default(""),
  notes: text("notes").notNull().default(""),
  /** A prospect is a company in the sales pipeline. Winning a deal makes it a client. */
  lifecycle: clientLifecycleEnum("lifecycle").notNull().default("client"),
  // Printed on the client's quotes and invoices.
  billingAddress: text("billing_address").notNull().default(""),
  billingEmail: text("billing_email").notNull().default(""),
  taxId: text("tax_id").notNull().default(""),
  /** Optional link to the client's Google Drive folder. */
  driveUrl: text("drive_url").notNull().default(""),
  customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** The kind of the person's role, copied from it so queries can tell team from client users. */
    role: roleEnum("role").notNull().default("member"),
    /** What the person may do. See src/lib/permissions.ts. */
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    /** Set only for users with the client role: the client account they belong to. */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    /** What an hour of this person's time costs the business, in minor units. Used for project profit. */
    costRate: bigint("cost_rate", { mode: "number" }),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Null while an invited person has not chosen a password yet. */
    passwordSetAt: timestamp("password_set_at", { withTimezone: true }),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Two-factor sign-in with an authenticator app.
    /** The shared secret, encrypted with the app secret. Set while setting up, kept once confirmed. */
    totpSecret: text("totp_secret"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** The last 30-second step a code was accepted for, so a code cannot be used twice. */
    totpLastStep: bigint("totp_last_step", { mode: "number" }),
    // Notifications.
    /** The person's own time zone. Null uses the workspace time zone. */
    timezone: text("timezone"),
    quietHoursOn: boolean("quiet_hours_on").notNull().default(true),
    /** Quiet hours as minutes after midnight in the person's time zone. Default 22:00 to 08:00. */
    quietStart: integer("quiet_start").notNull().default(1320),
    quietEnd: integer("quiet_end").notNull().default(480),
    /** When the daily digest email goes out, as minutes after midnight in the person's time zone. */
    digestTime: integer("digest_time").notNull().default(540),
    lastDigestOn: date("last_digest_on"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_unique").on(sql`lower(${t.email})`), index("users_role_id_idx").on(t.roleId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** SHA-256 of the cookie token. The raw token is never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** Short prefix for task numbers, e.g. WEB gives WEB-12. */
    key: text("key").notNull().unique(),
    description: text("description").notNull().default(""),
    status: projectStatusEnum("status").notNull().default("active"),
    startDate: date("start_date"),
    dueDate: date("due_date"),
    budgetMinutes: integer("budget_minutes"),
    /** Agreed fee in minor units (cents), copied from the deal that opened the project. */
    contractValue: bigint("contract_value", { mode: "number" }),
    /** Hourly billing rate in minor units. Null uses the workspace default. */
    hourlyRate: bigint("hourly_rate", { mode: "number" }),
    /** Off by default: nothing reaches the client portal until someone shares the project. */
    clientVisible: boolean("client_visible").notNull().default(false),
    /** Optional link to the project's Google Drive folder. */
    driveUrl: text("drive_url").notNull().default(""),
    /** The person who answers for the project. Automations can notify or assign "the project lead". */
    leadId: uuid("lead_id").references(() => users.id, { onDelete: "set null" }),
    customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
    taskSeq: integer("task_seq").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("projects_client_idx").on(t.clientId)],
);

export const lists = pgTable(
  "lists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("lists_project_idx").on(t.projectId)],
);

export const statuses = pgTable(
  "statuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: statusCategoryEnum("category").notNull().default("todo"),
    color: text("color").notNull().default("#8A8780"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("statuses_project_idx").on(t.projectId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    listId: uuid("list_id").references(() => lists.id, { onDelete: "set null" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => tasks.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    statusId: uuid("status_id")
      .notNull()
      .references(() => statuses.id, { onDelete: "restrict" }),
    priority: priorityEnum("priority").notNull().default("normal"),
    startDate: date("start_date"),
    dueDate: date("due_date"),
    estimateMinutes: integer("estimate_minutes"),
    position: doublePrecision("position").notNull().default(0),
    /** Tasks are shown in the client portal only when this and the project's flag are both on. */
    clientVisible: boolean("client_visible").notNull().default(true),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tasks_project_number_unique").on(t.projectId, t.number),
    index("tasks_project_idx").on(t.projectId),
    index("tasks_parent_idx").on(t.parentId),
    index("tasks_due_idx").on(t.dueDate),
  ],
);

export const taskAssignees = pgTable(
  "task_assignees",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_assignees_user_idx").on(t.userId)],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("comments_task_idx").on(t.taskId)],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** The working day the time counts towards, in the workspace time zone. */
    workDate: date("work_date").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    /** Null while a timer is running. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    minutes: integer("minutes").notNull().default(0),
    billable: boolean("billable").notNull().default(true),
    note: text("note").notNull().default(""),
    /** The invoice this time was billed on. Null means not billed yet. No foreign key: invoices are defined later in this file. */
    invoiceId: uuid("invoice_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("time_entries_user_date_idx").on(t.userId, t.workDate),
    index("time_entries_invoice_idx").on(t.invoiceId),
    index("time_entries_task_idx").on(t.taskId),
    index("time_entries_project_idx").on(t.projectId),
    // One running timer per person.
    uniqueIndex("time_entries_one_running").on(t.userId).where(sql`${t.endedAt} is null`),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** Dotted verb, e.g. task.update or user.create. */
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    summary: text("summary").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_entity_idx").on(t.entityType, t.entityId),
    index("audit_created_idx").on(t.createdAt),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    /** The event type, e.g. assigned or approval_needed. See src/lib/notifications.ts. */
    kind: text("kind").notNull(),
    /** Which part of the suite it came from, for the inbox filter. */
    module: text("module").notNull().default("projects"),
    title: text("title").notNull(),
    link: text("link").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** False when the person turned the in-app channel off for this event; the row then only drives email or push. */
    inApp: boolean("in_app").notNull().default(true),
    /** "instant" or "digest" when the person wants this by email; null for none. */
    emailMode: text("email_mode"),
    emailDoneAt: timestamp("email_done_at", { withTimezone: true }),
    /** True when the person wants a browser push for this. */
    push: boolean("push").notNull().default(false),
    pushDoneAt: timestamp("push_done_at", { withTimezone: true }),
    /** Instant email and push wait until this time, which is the end of the person's quiet hours when they are in them. */
    deliverAfter: timestamp("deliver_after", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.readAt),
    index("notifications_pending_email_idx").on(t.deliverAfter).where(sql`${t.emailMode} is not null and ${t.emailDoneAt} is null`),
  ],
);

// Sales ----------------------------------------------------------------------

/** People at a client or prospect. Separate from portal users, who can sign in. */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    jobTitle: text("job_title").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** Custom field values keyed by custom field id. */
    customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("contacts_client_idx").on(t.clientId), index("contacts_email_idx").on(sql`lower(${t.email})`)],
);

/** Columns of the pipeline board, in order. Won and lost are deal statuses, not stages. */
export const pipelineStages = pgTable("pipeline_stages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Chance of winning a deal at this stage, 0 to 100. Drives the weighted forecast. */
  probability: integer("probability").notNull().default(50),
  color: text("color").notNull().default("#8A8780"),
  position: integer("position").notNull().default(0),
});

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    companyName: text("company_name").notNull().default(""),
    source: text("source").notNull().default(""),
    message: text("message").notNull().default(""),
    status: leadStatusEnum("status").notNull().default("new"),
    disqualifiedReason: text("disqualified_reason").notNull().default(""),
    customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("leads_status_idx").on(t.status, t.createdAt)],
);

export const deals = pgTable(
  "deals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull().unique(),
    title: text("title").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    /** Kept after the deal closes, so reports can show where deals were lost. */
    stageId: uuid("stage_id")
      .notNull()
      .references(() => pipelineStages.id, { onDelete: "restrict" }),
    status: dealStatusEnum("status").notNull().default("open"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** Deal value in minor units (cents) of the workspace currency. */
    amount: bigint("amount", { mode: "number" }).notNull().default(0),
    expectedCloseDate: date("expected_close_date"),
    source: text("source").notNull().default(""),
    lostReason: text("lost_reason").notNull().default(""),
    notes: text("notes").notNull().default(""),
    customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
    position: doublePrecision("position").notNull().default(0),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** The project opened when the deal was won. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("deals_stage_idx").on(t.stageId),
    index("deals_client_idx").on(t.clientId),
    index("deals_owner_idx").on(t.ownerId),
    index("deals_status_idx").on(t.status),
  ],
);

/**
 * Calls, emails, meetings, notes and to-dos on a deal, lead, contact or company.
 * An entry with a due date and no doneAt is an open follow-up.
 */
export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: activityTypeEnum("type").notNull().default("note"),
    subject: text("subject").notNull(),
    body: text("body").notNull().default(""),
    dueDate: date("due_date"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("activities_deal_idx").on(t.dealId),
    index("activities_lead_idx").on(t.leadId),
    index("activities_contact_idx").on(t.contactId),
    index("activities_client_idx").on(t.clientId),
    index("activities_open_idx").on(t.ownerId, t.dueDate).where(sql`${t.doneAt} is null`),
  ],
);

/** Extra fields an admin adds to a kind of record. */
export const customFields = pgTable(
  "custom_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entity: customFieldEntityEnum("entity").notNull(),
    label: text("label").notNull(),
    type: customFieldTypeEnum("type").notNull().default("text"),
    /** Choices for a dropdown or multi-select field. */
    options: jsonb("options").$type<string[]>().notNull().default([]),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("custom_fields_entity_idx").on(t.entity, t.position)],
);

/**
 * Recent submissions of the public enquiry form, kept for a day so the form
 * can be rate limited. The key is a hash of the sender's address, never the address.
 */
export const intakeHits = pgTable(
  "intake_hits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("intake_hits_created_idx").on(t.createdAt)],
);

// Finance --------------------------------------------------------------------

/** Totals are stored with the document so lists and reports never recompute them. All money is minor units. */
const documentTotals = {
  /** Tax rate in basis points, fixed on the document so later settings changes do not alter it. */
  taxBp: integer("tax_bp").notNull().default(0),
  subtotal: bigint("subtotal", { mode: "number" }).notNull().default(0),
  taxAmount: bigint("tax_amount", { mode: "number" }).notNull().default(0),
  total: bigint("total", { mode: "number" }).notNull().default(0),
};

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null while a draft. Assigned when the invoice is issued and never reused. */
    number: integer("number").unique(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    status: invoiceStatusEnum("status").notNull().default("draft"),
    issueDate: date("issue_date"),
    dueDate: date("due_date"),
    notes: text("notes").notNull().default(""),
    ...documentTotals,
    amountPaid: bigint("amount_paid", { mode: "number" }).notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("invoices_client_idx").on(t.clientId),
    index("invoices_project_idx").on(t.projectId),
    index("invoices_status_idx").on(t.status, t.dueDate),
  ],
);

export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").notNull().unique(),
    title: text("title").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
    status: quoteStatusEnum("status").notNull().default("draft"),
    issueDate: date("issue_date").notNull(),
    validUntil: date("valid_until"),
    notes: text("notes").notNull().default(""),
    ...documentTotals,
    /** The invoice made from this quote, once it has been accepted and billed. */
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("quotes_client_idx").on(t.clientId), index("quotes_deal_idx").on(t.dealId)],
);

/** Lines of a quote or an invoice. Exactly one of the two ids is set. */
export const lineItems = pgTable(
  "line_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "cascade" }),
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "cascade" }),
    description: text("description").notNull(),
    /** Quantity in hundredths, so 1.5 hours is 150. */
    quantity: integer("quantity").notNull().default(100),
    /** Price per unit in minor units. Negative for a discount line. */
    unitPrice: bigint("unit_price", { mode: "number" }).notNull().default(0),
    amount: bigint("amount", { mode: "number" }).notNull().default(0),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("line_items_invoice_idx").on(t.invoiceId), index("line_items_quote_idx").on(t.quoteId)],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "restrict" }),
    amount: bigint("amount", { mode: "number" }).notNull(),
    paidOn: date("paid_on").notNull(),
    method: text("method").notNull().default(""),
    reference: text("reference").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("payments_invoice_idx").on(t.invoiceId), index("payments_paid_on_idx").on(t.paidOn)],
);

/** Money a team member spent for the business, waiting for or past a finance decision. */
export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    spentOn: date("spent_on").notNull(),
    category: text("category").notNull(),
    vendor: text("vendor").notNull().default(""),
    description: text("description").notNull().default(""),
    amount: bigint("amount", { mode: "number" }).notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    status: expenseStatusEnum("status").notNull().default("submitted"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    index("expenses_user_idx").on(t.userId, t.spentOn),
    index("expenses_status_idx").on(t.status),
    index("expenses_project_idx").on(t.projectId),
  ],
);

// People -----------------------------------------------------------------------

/** The employment record of a team member. One row per user; created the first time it is edited. */
export const employees = pgTable("employees", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  jobTitle: text("job_title").notNull().default(""),
  department: text("department").notNull().default(""),
  employmentType: employmentTypeEnum("employment_type").notNull().default("full_time"),
  startDate: date("start_date"),
  endDate: date("end_date"),
  managerId: uuid("manager_id").references(() => users.id, { onDelete: "set null" }),
  // Contact details the person keeps up to date themselves.
  phone: text("phone").notNull().default(""),
  personalEmail: text("personal_email").notNull().default(""),
  address: text("address").notNull().default(""),
  emergencyName: text("emergency_name").notNull().default(""),
  emergencyPhone: text("emergency_phone").notNull().default(""),
  /** Seen only by people with People access, never by the employee. */
  hrNotes: text("hr_notes").notNull().default(""),
  /** Custom fields. Like the HR notes, seen only by people with People access. */
  customValues: jsonb("custom_values").$type<CustomValues>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leaveTypes = pgTable("leave_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Yearly allowance in half days, so 20 days is 40. Zero means no fixed allowance. */
  allowance: integer("allowance").notNull().default(0),
  paid: boolean("paid").notNull().default(true),
  position: integer("position").notNull().default(0),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    typeId: uuid("type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** Working time taken, in half days, fixed when the request is made. */
    halfDays: integer("half_days").notNull(),
    reason: text("reason").notNull().default(""),
    status: leaveStatusEnum("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("leave_requests_user_idx").on(t.userId, t.startDate), index("leave_requests_status_idx").on(t.status, t.startDate)],
);

export const holidays = pgTable("holidays", {
  id: uuid("id").primaryKey().defaultRandom(),
  day: date("day").notNull().unique(),
  name: text("name").notNull(),
});

/** One row per check-in. An open row has no check-out time. */
export const attendance = pgTable(
  "attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The working day it counts towards, in the workspace time zone. */
    workDate: date("work_date").notNull(),
    checkIn: timestamp("check_in", { withTimezone: true }).notNull(),
    checkOut: timestamp("check_out", { withTimezone: true }),
    /** Set when someone with People access corrected the times by hand. */
    editedBy: uuid("edited_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    index("attendance_user_date_idx").on(t.userId, t.workDate),
    index("attendance_date_idx").on(t.workDate),
    uniqueIndex("attendance_one_open").on(t.userId).where(sql`${t.checkOut} is null`),
  ],
);

export const checklistTemplates = pgTable("checklist_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  kind: checklistKindEnum("kind").notNull().default("onboarding"),
  items: jsonb("items").$type<string[]>().notNull().default([]),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

/** A checklist started for one person, copied from a template so later template edits do not change it. */
export const checklists = pgTable(
  "checklists",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: checklistKindEnum("kind").notNull().default("onboarding"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("checklists_user_idx").on(t.userId)],
);

export const checklistItems = pgTable(
  "checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    checklistId: uuid("checklist_id")
      .notNull()
      .references(() => checklists.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("checklist_items_checklist_idx").on(t.checklistId, t.position)],
);

/** Pay history. Each row is what the person was paid from its date until the next row. */
export const compensation = pgTable(
  "compensation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    effectiveDate: date("effective_date").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(),
    period: payPeriodEnum("period").notNull().default("month"),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("compensation_user_idx").on(t.userId, t.effectiveDate)],
);

// Go-live foundation -----------------------------------------------------------

/**
 * Single-use links and sign-in steps: an invitation, a password reset, or the
 * wait between a correct password and the two-factor code. Only the SHA-256 of
 * the token is stored.
 */
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** invite, reset or mfa */
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("auth_tokens_user_idx").on(t.userId, t.kind)],
);

/** One-time codes for signing in when the authenticator app is not to hand. Stored hashed. */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

/** How one person wants to hear about one kind of event. Missing rows use the event's defaults. */
export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    inApp: boolean("in_app").notNull().default(true),
    /** off, instant or digest */
    email: text("email").notNull().default("off"),
    push: boolean("push").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.event] })],
);

/** A browser that agreed to receive push notifications for a person. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/**
 * Every email the suite sends. A row is written in the same transaction as the
 * change that causes it, and the worker sends it. The body is kept only until
 * the email is sent; what remains is the log shown on the related record.
 */
export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** transactional or marketing */
    stream: text("stream").notNull().default("transactional"),
    /** invite, password_reset, notification, digest, test and so on. */
    template: text("template").notNull(),
    toAddress: text("to_address").notNull(),
    toName: text("to_name").notNull().default(""),
    subject: text("subject").notNull(),
    html: text("html"),
    text: text("text"),
    /** queued, sent, delivered, failed, bounced, complained or suppressed */
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    providerId: text("provider_id"),
    /** The record the email is about, so it can be listed there. */
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("email_messages_due_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'queued'`),
    index("email_messages_entity_idx").on(t.entityType, t.entityId),
    index("email_messages_provider_idx").on(t.providerId),
    index("email_messages_created_idx").on(t.createdAt),
  ],
);

/** Addresses the suite will not email: they bounced, complained, or were added by hand. */
export const emailSuppressions = pgTable("email_suppressions", {
  address: text("address").primaryKey(),
  /** bounce, complaint or manual */
  reason: text("reason").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: createdAt(),
});

/**
 * A file attached to a record. The bytes live in object storage under
 * `storageKey`; this row decides who may fetch them. Uploading the same name
 * to the same record again adds a version and keeps the old one.
 */
export const files = pgTable(
  "files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** task, project, client, deal, employee or invoice */
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    name: text("name").notNull(),
    version: integer("version").notNull().default(1),
    size: bigint("size", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    sha256: text("sha256").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("files_entity_idx").on(t.entityType, t.entityId),
    uniqueIndex("files_version_unique").on(t.entityType, t.entityId, sql`lower(${t.name})`, t.version),
  ],
);

/** One row per backup attempt, so the last good backup is visible in the app. */
export const backupRuns = pgTable(
  "backup_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** running, ok or failed */
    status: text("status").notNull().default("running"),
    location: text("location").notNull().default(""),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    sha256: text("sha256"),
    error: text("error"),
    /** What pruning removed, for the record. */
    pruned: integer("pruned").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("backup_runs_started_idx").on(t.startedAt)],
);

/** Lets the worker run each scheduled job once per period, even after a restart or with two workers. */
export const jobRuns = pgTable(
  "job_runs",
  {
    job: text("job").notNull(),
    /** The period the run covers, e.g. 2026-12-08 for a daily job. */
    period: text("period").notNull(),
    ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
    detail: text("detail").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.job, t.period] })],
);

// Automations, API and webhooks ---------------------------------------------------

/** What an event carries besides its type and record. */
export type EventPayload = {
  summary?: string;
  /** Field name to [before, after], for "field changed" triggers. */
  changes?: Record<string, [unknown, unknown]>;
  /** Free data: the body of an incoming webhook, the fields of a submitted form. */
  data?: Record<string, unknown>;
};

/**
 * Things that happened to records. A row is written in the same transaction as
 * the audit entry it comes from; the worker turns rows into automation runs and
 * webhook deliveries, and the API serves them as a feed.
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Rising number, used as the cursor of the API feed. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    /** Dotted name, e.g. task.updated or payment.received. See src/lib/events.ts. */
    type: text("type").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    payload: jsonb("payload").$type<EventPayload>().notNull().default({}),
    /** The automation run that caused this event, and how deep the chain is. Stops loops. */
    causedByRunId: uuid("caused_by_run_id"),
    depth: integer("depth").notNull().default(0),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("events_seq_unique").on(t.seq),
    index("events_pending_idx").on(t.createdAt).where(sql`${t.dispatchedAt} is null`),
    index("events_type_idx").on(t.type, t.createdAt),
  ],
);

export type AutomationTrigger = Record<string, unknown> & { kind: string };
export type AutomationConditions = { match: "all" | "any"; rules: { field: string; op: string; value?: string }[] };
export type AutomationStep = Record<string, unknown> & { kind: string };

/** A rule: when the trigger happens and the conditions hold, run the steps in order. */
export const automations = pgTable(
  "automations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** projects, sales, finance or general. Decides which module lead may switch a template on and off. */
    module: text("module").notNull().default("general"),
    enabled: boolean("enabled").notNull().default(false),
    /** Set on the ready-made automations, so each exists once. */
    templateKey: text("template_key").unique(),
    trigger: jsonb("trigger").$type<AutomationTrigger>().notNull(),
    conditions: jsonb("conditions").$type<AutomationConditions>().notNull().default({ match: "all", rules: [] }),
    steps: jsonb("steps").$type<AutomationStep[]>().notNull().default([]),
    /** For schedule triggers: when it runs next. */
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("automations_enabled_idx").on(t.enabled)],
);

export type RunLogEntry = { at: string; step: number | null; label: string; ok: boolean; detail: string };

/** One execution of an automation, with what each step did. */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    automationId: uuid("automation_id")
      .notNull()
      .references(() => automations.id, { onDelete: "cascade" }),
    /** queued, running, waiting, retrying, succeeded, failed or skipped */
    status: text("status").notNull().default("queued"),
    /** What set it off, in words, for the run log. */
    reason: text("reason").notNull().default(""),
    eventId: uuid("event_id"),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    /** The event payload and anything earlier steps produced. */
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default({}),
    stepIndex: integer("step_index").notNull().default(0),
    /** When a queued, waiting or retrying run is next due. */
    resumeAt: timestamp("resume_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    error: text("error").notNull().default(""),
    log: jsonb("log").$type<RunLogEntry[]>().notNull().default([]),
    /** Stops a date or schedule trigger from firing twice for the same record and day. */
    dedupeKey: text("dedupe_key"),
    depth: integer("depth").notNull().default(0),
    /** Set while a worker is running it. A run left locked for long means the worker stopped part-way. */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("automation_runs_automation_idx").on(t.automationId, t.createdAt),
    index("automation_runs_due_idx").on(t.resumeAt).where(sql`${t.status} in ('queued', 'waiting', 'retrying')`),
    uniqueIndex("automation_runs_dedupe_unique").on(t.automationId, t.dedupeKey),
  ],
);

/**
 * Tokens for the REST API. The raw token is shown once; only its SHA-256 is
 * stored. A personal token acts as its owner, a service token as the role it
 * is bound to; both are narrowed further by their scopes.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** personal or service */
    kind: text("kind").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id").references(() => roles.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** The start of the token, so it can be recognised in the list. */
    hint: text("hint").notNull(),
    /** e.g. ["projects:read", "sales:write"] */
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId)],
);

/** Request counters per key and time window, for API tokens and incoming webhooks. */
export const rateWindows = pgTable(
  "rate_windows",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** Somewhere events are sent: an n8n or Zapier webhook URL, or a script of your own. */
export const webhookEndpoints = pgTable("webhook_endpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  url: text("url").notNull(),
  /** The signing secret, encrypted. Shown once when created or rolled. */
  secretSealed: text("secret_sealed").notNull(),
  /** Event types to send. Empty sends only what an automation step asks for. */
  events: jsonb("events").$type<string[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  /** Off by default: amounts are left out of what is sent. */
  includeMoney: boolean("include_money").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** One event sent to one endpoint, with every attempt counted. */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    eventId: uuid("event_id"),
    eventType: text("event_type").notNull(),
    /** The exact body sent, so a retry sends the same thing. */
    body: text("body").notNull(),
    /** pending, delivered or failed */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** Null when no further automatic attempt is planned. */
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    /** Set when an automation step owns the delivery; the run then decides when to try again. */
    runId: uuid("run_id"),
    responseStatus: integer("response_status"),
    responseSnippet: text("response_snippet").notNull().default(""),
    error: text("error").notNull().default(""),
    createdAt: createdAt(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [
    index("webhook_deliveries_endpoint_idx").on(t.endpointId, t.createdAt),
    index("webhook_deliveries_due_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending' and ${t.nextAttemptAt} is not null`),
  ],
);

/** A place that may send data in: a website form, n8n, Zapier. Each has its own URL. */
export const webhookSources = pgTable("webhook_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** SHA-256 of the token in the URL, for lookup. */
  tokenHash: text("token_hash").notNull().unique(),
  /** The same token, encrypted, so an admin can copy the URL again. */
  tokenSealed: text("token_sealed").notNull(),
  /** Optional signing secret, encrypted. When set, requests must carry a valid signature. */
  secretSealed: text("secret_sealed"),
  enabled: boolean("enabled").notNull().default(true),
  lastReceivedAt: timestamp("last_received_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** What each incoming webhook call carried and whether it was accepted. Kept for 30 days. */
export const webhookReceipts = pgTable(
  "webhook_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => webhookSources.id, { onDelete: "cascade" }),
    /** accepted or rejected */
    status: text("status").notNull(),
    reason: text("reason").notNull().default(""),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("webhook_receipts_source_idx").on(t.sourceId, t.createdAt)],
);

/** A service connected on the Integrations page. One row per provider. */
export const integrationConnections = pgTable("integration_connections", {
  provider: text("provider").primaryKey(),
  /** connected or error */
  status: text("status").notNull().default("connected"),
  /** API key or tokens, encrypted. Never returned to the browser. */
  credentialsSealed: text("credentials_sealed").notNull(),
  /** What to show for the connection, e.g. the end of the key. */
  label: text("label").notNull().default(""),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastError: text("last_error").notNull().default(""),
  connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});

export const integrationLogs = pgTable(
  "integration_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    /** info or error */
    level: text("level").notNull().default("info"),
    message: text("message").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("integration_logs_provider_idx").on(t.provider, t.createdAt)],
);

export type TemplateData = {
  /** Task list, checklist and project templates: the items to create. `list` names one of a project template's lists. */
  items?: { title: string; description?: string; dueInDays?: number | null; priority?: string; list?: string }[];
  /** Project templates: the lists to create. */
  lists?: string[];
  /** Form templates: the fields to ask for. */
  fields?: { label: string; type: string; required?: boolean }[];
};

/** Reusable starting points: projects, task lists, checklists, emails, messages, documents and forms. */
export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** project, task_list, checklist, email, message, document or form */
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Emails only. May hold merge fields. */
    subject: text("subject").notNull().default(""),
    /** The text of an email, message or document. May hold merge fields like {{client.name}}. */
    body: text("body").notNull().default(""),
    data: jsonb("data").$type<TemplateData>().notNull().default({}),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("templates_kind_idx").on(t.kind)],
);

export type Role = (typeof roleEnum.enumValues)[number];
export type ProjectStatus = (typeof projectStatusEnum.enumValues)[number];
export type StatusCategory = (typeof statusCategoryEnum.enumValues)[number];
export type Priority = (typeof priorityEnum.enumValues)[number];
export type ClientLifecycle = (typeof clientLifecycleEnum.enumValues)[number];
export type DealStatus = (typeof dealStatusEnum.enumValues)[number];
export type LeadStatus = (typeof leadStatusEnum.enumValues)[number];
export type ActivityType = (typeof activityTypeEnum.enumValues)[number];
export type CustomFieldType = (typeof customFieldTypeEnum.enumValues)[number];
export type CustomFieldEntity = (typeof customFieldEntityEnum.enumValues)[number];
/**
 * Most values are stored as strings (money in minor units, a person as their id,
 * a file as the id of an attachment); checkboxes as booleans and multi-selects as lists.
 */
export type CustomValues = Record<string, string | boolean | string[]>;
export type QuoteStatus = (typeof quoteStatusEnum.enumValues)[number];
export type InvoiceStatus = (typeof invoiceStatusEnum.enumValues)[number];
export type ExpenseStatus = (typeof expenseStatusEnum.enumValues)[number];
export type EmploymentType = (typeof employmentTypeEnum.enumValues)[number];
export type LeaveStatus = (typeof leaveStatusEnum.enumValues)[number];
export type ChecklistKind = (typeof checklistKindEnum.enumValues)[number];
export type PayPeriod = (typeof payPeriodEnum.enumValues)[number];
export type RoleRow = typeof roles.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type AutomationRow = typeof automations.$inferSelect;
export type AutomationRunRow = typeof automationRuns.$inferSelect;
export type TemplateRow = typeof templates.$inferSelect;
