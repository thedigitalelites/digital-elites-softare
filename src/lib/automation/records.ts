/**
 * Loads a record as a "bundle" for conditions, merge fields and webhooks: one
 * flat object per namespace (the record itself, then its project, client and
 * so on), plus the ids steps need to act. Used by the worker, so it imports
 * nothing from Next.js. No permission check happens here: callers decide who
 * may see the result, and money is hidden at the point of rendering.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { clients, contacts, deals, expenses, invoices, leads, lists, pipelineStages, projects, statuses, taskAssignees, tasks, users, workspace, type CustomValues } from "@/db/schema";
import { documentNumber } from "../finance";
import { dealRef } from "../sales";
import type { EntityKey } from "./catalog";
import type { Bundle } from "./merge";

/** What steps need to know about the record besides its fields. */
export type Refs = {
  entity: EntityKey;
  id: string;
  /** Short name for logs and notifications, e.g. "WEB-12 Homepage copy". */
  label: string;
  /** Path inside the app. */
  link: string;
  projectId: string | null;
  clientId: string | null;
  projectLeadId: string | null;
  assigneeIds: string[];
  ownerId: string | null;
  creatorId: string | null;
  /** The address an email "to the record" goes to. */
  email: string;
  emailName: string;
};

export type Loaded = { bundle: Bundle; refs: Refs };

export type WorkspaceInfo = { name: string; currency: string; timezone: string; invoicePrefix: string; appUrl: string };

export async function workspaceInfo(): Promise<WorkspaceInfo> {
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  const appUrl = (process.env.APP_URL ?? "").trim().replace(/\/+$/, "") || "http://localhost:3000";
  return { name: ws?.name ?? "", currency: ws?.currency ?? "USD", timezone: ws?.timezone ?? "UTC", invoicePrefix: ws?.invoicePrefix ?? "INV-", appUrl };
}

const custom = (values: CustomValues | null | undefined): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values ?? {}).map(([id, value]) => [`cf_${id}`, value]));

async function nameOf(userId: string | null): Promise<string> {
  if (!userId) return "";
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.name ?? "";
}

function clientFields(row: typeof clients.$inferSelect, ws: WorkspaceInfo): Record<string, unknown> {
  return {
    id: row.id,
    name: row.name,
    contact_name: row.contactName,
    contact_email: row.contactEmail,
    phone: row.phone,
    website: row.website,
    lifecycle: row.lifecycle,
    billing_email: row.billingEmail,
    url: `${ws.appUrl}/clients/${row.id}`,
    ...custom(row.customValues),
  };
}

async function loadClientRow(id: string | null) {
  if (!id) return null;
  const [row] = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
  return row ?? null;
}

async function projectFields(row: typeof projects.$inferSelect, ws: WorkspaceInfo): Promise<Record<string, unknown>> {
  return {
    id: row.id,
    name: row.name,
    key: row.key,
    description: row.description,
    status: row.status,
    start_date: row.startDate,
    due_date: row.dueDate,
    lead: await nameOf(row.leadId),
    contract_value: row.contractValue,
    url: `${ws.appUrl}/projects/${row.id}`,
    ...custom(row.customValues),
  };
}

async function loadProjectRow(id: string | null) {
  if (!id) return null;
  const [row] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  return row ?? null;
}

const blankRefs = (entity: EntityKey, id: string): Refs => ({
  entity,
  id,
  label: "",
  link: "/",
  projectId: null,
  clientId: null,
  projectLeadId: null,
  assigneeIds: [],
  ownerId: null,
  creatorId: null,
  email: "",
  emailName: "",
});

const LOADERS: Record<EntityKey, (id: string, ws: WorkspaceInfo) => Promise<Loaded | null>> = {
  async task(id, ws) {
    const [row] = await db
      .select({ task: tasks, statusName: statuses.name, statusCategory: statuses.category, listName: lists.name })
      .from(tasks)
      .innerJoin(statuses, eq(tasks.statusId, statuses.id))
      .leftJoin(lists, eq(tasks.listId, lists.id))
      .where(eq(tasks.id, id))
      .limit(1);
    if (!row) return null;
    const project = await loadProjectRow(row.task.projectId);
    if (!project) return null;
    const client = await loadClientRow(project.clientId);
    const assignees = await db
      .select({ id: users.id, name: users.name })
      .from(taskAssignees)
      .innerJoin(users, eq(taskAssignees.userId, users.id))
      .where(eq(taskAssignees.taskId, id));
    const ref = `${project.key}-${row.task.number}`;
    const link = `/projects/${project.id}?task=${id}`;
    return {
      bundle: {
        task: {
          id,
          ref,
          title: row.task.title,
          description: row.task.description,
          status: row.statusName,
          status_category: row.statusCategory,
          done: row.task.completedAt !== null,
          priority: row.task.priority,
          start_date: row.task.startDate,
          due_date: row.task.dueDate,
          estimate_minutes: row.task.estimateMinutes,
          list: row.listName ?? "",
          assignees: assignees.map((a) => a.name).join(", "),
          assignee_count: assignees.length,
          url: `${ws.appUrl}${link}`,
          ...custom(row.task.customValues),
        },
        project: await projectFields(project, ws),
        client: client ? clientFields(client, ws) : undefined,
      },
      refs: {
        ...blankRefs("task", id),
        label: `${ref} ${row.task.title}`,
        link,
        projectId: project.id,
        clientId: project.clientId,
        projectLeadId: project.leadId,
        assigneeIds: assignees.map((a) => a.id),
        creatorId: row.task.createdBy,
      },
    };
  },

  async project(id, ws) {
    const project = await loadProjectRow(id);
    if (!project) return null;
    const client = await loadClientRow(project.clientId);
    return {
      bundle: { project: await projectFields(project, ws), client: client ? clientFields(client, ws) : undefined },
      refs: { ...blankRefs("project", id), label: project.name, link: `/projects/${id}`, projectId: id, clientId: project.clientId, projectLeadId: project.leadId, creatorId: project.createdBy },
    };
  },

  async client(id, ws) {
    const client = await loadClientRow(id);
    if (!client) return null;
    return {
      bundle: { client: clientFields(client, ws) },
      refs: {
        ...blankRefs("client", id),
        label: client.name,
        link: `/clients/${id}`,
        clientId: id,
        creatorId: client.createdBy,
        email: client.contactEmail || client.billingEmail,
        emailName: client.contactName || client.name,
      },
    };
  },

  async contact(id, ws) {
    const [row] = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
    if (!row) return null;
    const client = await loadClientRow(row.clientId);
    return {
      bundle: {
        contact: {
          id,
          name: row.name,
          email: row.email,
          phone: row.phone,
          job_title: row.jobTitle,
          owner: await nameOf(row.ownerId),
          url: `${ws.appUrl}/sales/contacts/${id}`,
          ...custom(row.customValues),
        },
        client: client ? clientFields(client, ws) : undefined,
      },
      refs: { ...blankRefs("contact", id), label: row.name, link: `/sales/contacts/${id}`, clientId: row.clientId, ownerId: row.ownerId, creatorId: row.createdBy, email: row.email, emailName: row.name },
    };
  },

  async lead(id, ws) {
    const [row] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    if (!row) return null;
    return {
      bundle: {
        lead: {
          id,
          name: row.name,
          email: row.email,
          phone: row.phone,
          company: row.companyName,
          source: row.source,
          message: row.message,
          status: row.status,
          owner: await nameOf(row.ownerId),
          url: `${ws.appUrl}/sales/leads/${id}`,
          ...custom(row.customValues),
        },
      },
      refs: { ...blankRefs("lead", id), label: row.name, link: `/sales/leads/${id}`, ownerId: row.ownerId, creatorId: row.createdBy, email: row.email, emailName: row.name },
    };
  },

  async deal(id, ws) {
    const [row] = await db
      .select({ deal: deals, stageName: pipelineStages.name })
      .from(deals)
      .innerJoin(pipelineStages, eq(deals.stageId, pipelineStages.id))
      .where(eq(deals.id, id))
      .limit(1);
    if (!row) return null;
    const client = await loadClientRow(row.deal.clientId);
    const [contact] = row.deal.contactId ? await db.select().from(contacts).where(eq(contacts.id, row.deal.contactId)).limit(1) : [];
    const project = await loadProjectRow(row.deal.projectId);
    const ref = dealRef(row.deal.number);
    return {
      bundle: {
        deal: {
          id,
          ref,
          title: row.deal.title,
          stage: row.stageName,
          status: row.deal.status,
          value: row.deal.amount,
          expected_close_date: row.deal.expectedCloseDate,
          source: row.deal.source,
          lost_reason: row.deal.lostReason,
          owner: await nameOf(row.deal.ownerId),
          url: `${ws.appUrl}/sales/deals/${id}`,
          ...custom(row.deal.customValues),
        },
        client: client ? clientFields(client, ws) : undefined,
        contact: contact ? { id: contact.id, name: contact.name, email: contact.email, phone: contact.phone, job_title: contact.jobTitle } : undefined,
        project: project ? await projectFields(project, ws) : undefined,
      },
      refs: {
        ...blankRefs("deal", id),
        label: `${ref} ${row.deal.title}`,
        link: `/sales/deals/${id}`,
        projectId: row.deal.projectId,
        clientId: row.deal.clientId,
        projectLeadId: project?.leadId ?? null,
        ownerId: row.deal.ownerId,
        creatorId: row.deal.createdBy,
        email: contact?.email || client?.contactEmail || "",
        emailName: contact?.name || client?.contactName || "",
      },
    };
  },

  async invoice(id, ws) {
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id)).limit(1);
    if (!row) return null;
    const client = await loadClientRow(row.clientId);
    const project = await loadProjectRow(row.projectId);
    const number = row.number === null ? "Draft" : documentNumber(ws.invoicePrefix, row.number);
    return {
      bundle: {
        invoice: {
          id,
          number,
          status: row.status,
          issue_date: row.issueDate,
          due_date: row.dueDate,
          total: row.total,
          amount_paid: row.amountPaid,
          balance: Math.max(row.total - row.amountPaid, 0),
          url: `${ws.appUrl}/finance/invoices/${id}`,
        },
        client: client ? clientFields(client, ws) : undefined,
        project: project ? await projectFields(project, ws) : undefined,
      },
      refs: {
        ...blankRefs("invoice", id),
        label: `invoice ${number}`,
        link: `/finance/invoices/${id}`,
        projectId: row.projectId,
        clientId: row.clientId,
        projectLeadId: project?.leadId ?? null,
        creatorId: row.createdBy,
        email: client?.billingEmail || client?.contactEmail || "",
        emailName: client?.contactName || client?.name || "",
      },
    };
  },

  async expense(id, ws) {
    const [row] = await db.select().from(expenses).where(eq(expenses.id, id)).limit(1);
    if (!row) return null;
    const project = await loadProjectRow(row.projectId);
    return {
      bundle: {
        expense: {
          id,
          category: row.category,
          vendor: row.vendor,
          description: row.description,
          spent_on: row.spentOn,
          amount: row.amount,
          status: row.status,
          submitted_by: await nameOf(row.userId),
          url: `${ws.appUrl}/expenses`,
        },
        project: project ? await projectFields(project, ws) : undefined,
      },
      refs: { ...blankRefs("expense", id), label: `${row.category} expense`, link: "/expenses", projectId: row.projectId, projectLeadId: project?.leadId ?? null, creatorId: row.userId },
    };
  },
};

/** The record and what hangs off it, or null when it no longer exists. */
export async function loadRecord(entity: EntityKey, id: string, ws: WorkspaceInfo): Promise<Loaded | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return LOADERS[entity](id, ws);
}

/** The ids of records whose date field holds a given day. Drives "a date is reached" triggers. */
export async function recordsOnDate(entity: EntityKey, field: string, day: string): Promise<string[]> {
  const key = `${entity}.${field}`;
  let rows: { id: string }[] = [];
  if (key === "task.due_date") rows = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.dueDate, day)).limit(2000);
  else if (key === "task.start_date") rows = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.startDate, day)).limit(2000);
  else if (key === "project.due_date") rows = await db.select({ id: projects.id }).from(projects).where(eq(projects.dueDate, day)).limit(2000);
  else if (key === "project.start_date") rows = await db.select({ id: projects.id }).from(projects).where(eq(projects.startDate, day)).limit(2000);
  else if (key === "deal.expected_close_date") rows = await db.select({ id: deals.id }).from(deals).where(eq(deals.expectedCloseDate, day)).limit(2000);
  else if (key === "invoice.due_date") rows = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.dueDate, day)).limit(2000);
  else if (key === "invoice.issue_date") rows = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.issueDate, day)).limit(2000);
  else if (key === "expense.spent_on") rows = await db.select({ id: expenses.id }).from(expenses).where(eq(expenses.spentOn, day)).limit(2000);
  return rows.map((r) => r.id);
}

/** Names for a list of user ids, for the run log. */
export async function userNames(ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: users.name }).from(users).where(and(inArray(users.id, ids), eq(users.isActive, true)));
  return new Map(rows.map((r) => [r.id, r.name]));
}
