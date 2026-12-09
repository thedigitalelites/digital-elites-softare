/**
 * The ready-made automations. Each is an ordinary automation that arrives
 * switched off; an admin can open it, change it, and switch it on, and the
 * lead of its module can switch it on and off. Pure data.
 */
import type { TemplateData } from "@/db/schema";
import type { ModuleName } from "./catalog";
import type { Definition } from "./definition";

export type LibraryIds = {
  /** Built-in role key to role id. */
  roles: Record<string, string | undefined>;
  /** Library task list key to template id. */
  taskLists: Record<string, string | undefined>;
};

export type LibraryEntry = {
  key: string;
  name: string;
  description: string;
  module: Exclude<ModuleName, "general">;
  build: (ids: LibraryIds) => Pick<Definition, "trigger" | "conditions" | "steps"> | null;
};

/** Task lists the ready-made automations create tasks from. Stored as templates, so they can be edited. */
export const LIBRARY_TASK_LISTS: { key: string; name: string; description: string; data: TemplateData }[] = [
  {
    key: "client_onboarding",
    name: "Client onboarding",
    description: "The first tasks for a new client. Used by the ready-made client onboarding automation.",
    data: {
      items: [
        { title: "Kick-off call with {{client.name}}", description: "Agree goals, who decides what, and how often we report.", dueInDays: 3 },
        { title: "Collect brand assets and logins from {{client.name}}", description: "Logo files, brand guide, and access to the website, analytics and ad accounts.", dueInDays: 5 },
        { title: "Set up the shared Drive folder", dueInDays: 2 },
        { title: "Send the welcome email and the first-month plan", dueInDays: 2 },
        { title: "Confirm scope and timeline in writing", dueInDays: 7 },
      ],
    },
  },
];

const NO_CONDITIONS = { match: "all" as const, rules: [] };

export const LIBRARY: LibraryEntry[] = [
  {
    key: "task_overdue",
    name: "Overdue task reminder",
    description: "The day after a task's due date, if it is still open, tell its assignees and the project lead.",
    module: "projects",
    build: () => ({
      trigger: { kind: "date_reached", entity: "task", field: "due_date", offsetDays: 1, at: "09:00" },
      conditions: { match: "all", rules: [{ field: "task.done", op: "equals", value: "no" }] },
      steps: [{ kind: "notify", to: [{ type: "assignees" }, { type: "project_lead" }], message: "{{task.ref}} {{task.title}} is overdue. It was due {{task.due_date}}." }],
    }),
  },
  {
    key: "list_done",
    name: "List finished",
    description: "When the last open task in a list is closed, tell the project lead that the whole list is done.",
    module: "projects",
    build: () => ({
      trigger: { kind: "list_completed" },
      conditions: NO_CONDITIONS,
      steps: [{ kind: "notify", to: [{ type: "project_lead" }], message: 'Every task in the list "{{task.list}}" of {{project.name}} is done. The last one closed was {{task.ref}} {{task.title}}.' }],
    }),
  },
  {
    key: "task_qa",
    name: "Task ready for review",
    description: 'When a task moves to "In review", tell the project lead so it gets checked before the client sees it.',
    module: "projects",
    build: () => ({
      trigger: { kind: "status_changed", entity: "task", to: "In review" },
      conditions: NO_CONDITIONS,
      steps: [{ kind: "notify", to: [{ type: "project_lead" }], message: "{{task.ref}} {{task.title}} is ready for review." }],
    }),
  },
  {
    key: "new_lead",
    name: "New lead alert",
    description: "When a lead is added by hand, by the enquiry form or by a webhook, tell the sales lead.",
    module: "sales",
    build: ({ roles }) =>
      roles.sales_lead
        ? {
            trigger: { kind: "record_created", entity: "lead" },
            conditions: NO_CONDITIONS,
            steps: [{ kind: "notify", to: [{ type: "role", id: roles.sales_lead }], message: "New lead: {{lead.name}} {{lead.company}}. Source: {{lead.source}}." }],
          }
        : null,
  },
  {
    key: "client_onboarding",
    name: "Client onboarding",
    description: "When a deal is won and its project is open, add the onboarding tasks to the project and tell the project lead and the deal's owner.",
    module: "sales",
    build: ({ taskLists }) =>
      taskLists.client_onboarding
        ? {
            trigger: { kind: "field_changed", entity: "deal", field: "status", to: "won" },
            conditions: { match: "all", rules: [{ field: "project.name", op: "is_not_empty" }] },
            steps: [
              { kind: "create_tasks", project: "record", templateId: taskLists.client_onboarding },
              { kind: "notify", to: [{ type: "owner" }, { type: "project_lead" }], message: "Onboarding tasks for {{client.name}} are in {{project.name}}." },
            ],
          }
        : null,
  },
  {
    key: "invoice_overdue",
    name: "Overdue invoice reminder",
    description: "The day after an invoice's due date, if it is still unpaid, tell whoever raised it.",
    module: "finance",
    build: () => ({
      trigger: { kind: "date_reached", entity: "invoice", field: "due_date", offsetDays: 1, at: "09:00" },
      conditions: { match: "all", rules: [{ field: "invoice.status", op: "equals", value: "sent" }] },
      steps: [{ kind: "notify", to: [{ type: "creator" }], message: "Invoice {{invoice.number}} for {{client.name}} is overdue. {{invoice.balance}} is still owed." }],
    }),
  },
  {
    key: "payment_thanks",
    name: "Payment thank-you email",
    description: "When a payment is recorded, email the client's billing address to confirm it arrived.",
    module: "finance",
    build: () => ({
      trigger: { kind: "payment_received" },
      conditions: NO_CONDITIONS,
      steps: [
        {
          kind: "send_email",
          to: { type: "record" },
          templateId: null,
          subject: "We received your payment for invoice {{invoice.number}}",
          body: "Hello {{client.contact_name}},\n\nThank you. We received your payment of {{payment.amount}} for invoice {{invoice.number}} on {{payment.paid_on}}.\n\nThe balance on this invoice is now {{invoice.balance}}.\n\n{{workspace.name}}",
        },
      ],
    }),
  },
];
