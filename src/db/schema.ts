import { sql } from "drizzle-orm";
import {
  bigint,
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
export const customFieldTypeEnum = pgEnum("custom_field_type", ["text", "number", "date", "select", "checkbox"]);
export const customFieldEntityEnum = pgEnum("custom_field_entity", ["deal", "contact", "lead"]);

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
  createdAt: createdAt(),
});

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
    role: roleEnum("role").notNull().default("member"),
    /** Set only for users with the client role: the client account they belong to. */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    isActive: boolean("is_active").notNull().default(true),
    /** Lets a member use the Sales module. Owners and admins always can. */
    salesAccess: boolean("sales_access").notNull().default(false),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_unique").on(sql`lower(${t.email})`)],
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
    /** Off by default: nothing reaches the client portal until someone shares the project. */
    clientVisible: boolean("client_visible").notNull().default(false),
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
    createdAt: createdAt(),
  },
  (t) => [
    index("time_entries_user_date_idx").on(t.userId, t.workDate),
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
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    link: text("link").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.readAt)],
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

/** Extra fields an admin adds to deals, contacts or leads. */
export const customFields = pgTable(
  "custom_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entity: customFieldEntityEnum("entity").notNull(),
    label: text("label").notNull(),
    type: customFieldTypeEnum("type").notNull().default("text"),
    /** Choices for a select field. */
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
/** Text, number and select values are stored as strings; checkboxes as booleans. */
export type CustomValues = Record<string, string | boolean>;
