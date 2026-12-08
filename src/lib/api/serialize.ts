/**
 * How records look in the REST API. Pure, so the money rule is unit-tested:
 * when the caller may not see money in an area, the money keys are not sent
 * as null or zero: they are absent.
 */
import { customValuesOut, type CustomFieldDef } from "../custom-fields";
import type { CustomValues } from "@/db/schema";

const amount = (minor: number | null | undefined): string | null => (minor === null || minor === undefined ? null : (minor / 100).toFixed(2));
const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);

export type Custom = { defs: CustomFieldDef[]; seesMoney: boolean };
const custom = (values: CustomValues | null | undefined, c: Custom | undefined) => (c ? { custom_fields: customValuesOut(c.defs, values, c.seesMoney) } : {});

export function projectOut(
  p: { id: string; name: string; key: string; status: string; dueDate: string | null; clientId: string | null; clientName: string | null; archivedAt: Date | null; total?: number; done?: number },
  extra?: { description: string; startDate: string | null; leadId: string | null; budgetMinutes: number | null; contractValue: number | null; hourlyRate: number | null; customValues: CustomValues },
  money = false,
  c?: Custom,
) {
  return {
    id: p.id,
    name: p.name,
    key: p.key,
    status: p.status,
    due_date: p.dueDate,
    client: p.clientId ? { id: p.clientId, name: p.clientName } : null,
    archived: p.archivedAt !== null,
    ...(p.total !== undefined ? { task_count: p.total, tasks_done: p.done ?? 0 } : {}),
    ...(extra
      ? {
          description: extra.description,
          start_date: extra.startDate,
          lead_id: extra.leadId,
          budget_minutes: extra.budgetMinutes,
          ...(money ? { contract_value: amount(extra.contractValue), hourly_rate: amount(extra.hourlyRate) } : {}),
          ...custom(extra.customValues, c),
        }
      : {}),
  };
}

export function taskOut(
  t: {
    id: string;
    projectId: string;
    ref: string;
    title: string;
    description?: string;
    status: string;
    statusCategory: string;
    priority: string;
    startDate: string | null;
    dueDate: string | null;
    estimateMinutes: number | null;
    done: boolean;
    assignees: { id: string; name: string }[];
    createdAt?: Date;
    updatedAt?: Date;
    customValues?: CustomValues;
  },
  c?: Custom,
) {
  return {
    id: t.id,
    ref: t.ref,
    project_id: t.projectId,
    title: t.title,
    ...(t.description !== undefined ? { description: t.description } : {}),
    status: t.status,
    status_category: t.statusCategory,
    done: t.done,
    priority: t.priority,
    start_date: t.startDate,
    due_date: t.dueDate,
    estimate_minutes: t.estimateMinutes,
    assignees: t.assignees,
    ...(t.createdAt ? { created_at: iso(t.createdAt) } : {}),
    ...(t.updatedAt ? { updated_at: iso(t.updatedAt) } : {}),
    ...(t.customValues ? custom(t.customValues, c) : {}),
  };
}

export function clientOut(
  cl: { id: string; name: string; contactName: string; contactEmail: string; lifecycle: string; archivedAt: Date | null; phone?: string; website?: string; billingEmail?: string; customValues?: CustomValues },
  c?: Custom,
) {
  return {
    id: cl.id,
    name: cl.name,
    kind: cl.lifecycle,
    contact_name: cl.contactName,
    contact_email: cl.contactEmail,
    ...(cl.phone !== undefined ? { phone: cl.phone, website: cl.website ?? "", billing_email: cl.billingEmail ?? "" } : {}),
    archived: cl.archivedAt !== null,
    ...(cl.customValues ? custom(cl.customValues, c) : {}),
  };
}

export function contactOut(
  ct: { id: string; name: string; email: string; phone: string; jobTitle: string; clientId: string | null; clientName: string | null; ownerId: string | null; ownerName: string | null; createdAt: Date; customValues: CustomValues },
  c?: Custom,
) {
  return {
    id: ct.id,
    name: ct.name,
    email: ct.email,
    phone: ct.phone,
    job_title: ct.jobTitle,
    company: ct.clientId ? { id: ct.clientId, name: ct.clientName } : null,
    owner: ct.ownerId ? { id: ct.ownerId, name: ct.ownerName } : null,
    created_at: iso(ct.createdAt),
    ...custom(ct.customValues, c),
  };
}

export function leadOut(
  l: { id: string; name: string; email: string; phone: string; companyName: string; source: string; message: string; status: string; ownerId: string | null; ownerName: string | null; createdAt: Date; customValues: CustomValues },
  c?: Custom,
) {
  return {
    id: l.id,
    name: l.name,
    email: l.email,
    phone: l.phone,
    company: l.companyName,
    source: l.source,
    message: l.message,
    status: l.status,
    owner: l.ownerId ? { id: l.ownerId, name: l.ownerName } : null,
    created_at: iso(l.createdAt),
    ...custom(l.customValues, c),
  };
}

export function dealOut(
  d: {
    id: string;
    number: number;
    title: string;
    /** Null when the caller may not see deal values. */
    amount: number | null;
    status: string;
    stageName: string;
    expectedCloseDate: string | null;
    closedAt: Date | null;
    createdAt: Date;
    source: string;
    lostReason: string;
    clientId: string | null;
    clientName: string | null;
    ownerId: string | null;
    ownerName: string | null;
    projectId: string | null;
    customValues: CustomValues;
  },
  money: boolean,
  c?: Custom,
) {
  return {
    id: d.id,
    ref: `D-${d.number}`,
    title: d.title,
    status: d.status,
    stage: d.stageName,
    ...(money ? { value: amount(d.amount) } : {}),
    expected_close_date: d.expectedCloseDate,
    closed_at: iso(d.closedAt),
    source: d.source,
    lost_reason: d.lostReason,
    company: d.clientId ? { id: d.clientId, name: d.clientName } : null,
    owner: d.ownerId ? { id: d.ownerId, name: d.ownerName } : null,
    project_id: d.projectId,
    created_at: iso(d.createdAt),
    ...custom(d.customValues, c),
  };
}

/** Invoices are money records through and through: a caller who can list them sees the amounts. */
export function invoiceOut(
  i: {
    id: string;
    number: number | null;
    status: string;
    clientId: string;
    clientName: string;
    projectId: string | null;
    projectName: string | null;
    issueDate: string | null;
    dueDate: string | null;
    subtotal: number;
    taxAmount: number;
    total: number;
    amountPaid: number;
    createdAt: Date;
  },
  format: (n: number) => string,
  currency: string,
) {
  return {
    id: i.id,
    number: i.number === null ? null : format(i.number),
    status: i.status,
    client: { id: i.clientId, name: i.clientName },
    project: i.projectId ? { id: i.projectId, name: i.projectName } : null,
    issue_date: i.issueDate,
    due_date: i.dueDate,
    currency,
    subtotal: amount(i.subtotal),
    tax: amount(i.taxAmount),
    total: amount(i.total),
    amount_paid: amount(i.amountPaid),
    balance: amount(Math.max(i.total - i.amountPaid, 0)),
    created_at: iso(i.createdAt),
  };
}

export function personOut(p: { id: string; name: string; email: string; jobTitle: string | null; department: string | null; managerId: string | null }) {
  return { id: p.id, name: p.name, email: p.email, job_title: p.jobTitle ?? "", department: p.department ?? "", manager_id: p.managerId };
}
