/**
 * Creating leads, deals and draft invoices from outside the screens: the REST
 * API and automations. Each is numbered, audited and announced the way the
 * screens do it. Imports nothing from Next.js. Callers check permission first.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { clients, deals, invoices, leads, lineItems, pipelineStages, projects, workspace } from "@/db/schema";
import { canUseSales } from "../access";
import { writeAudit } from "../audit-log";
import { computeTotals } from "../finance";
import { notify } from "../notify";
import { can } from "../permissions";
import { activeUserIdsWhere } from "../role-data";
import { dealRef } from "../sales";
import type { OpActor, OpResult } from "./tasks";

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
const clip = (value: string | undefined, max: number): string => (value ?? "").trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type NewLead = {
  name: string;
  email?: string;
  phone?: string;
  companyName?: string;
  source?: string;
  message?: string;
  ownerId?: string | null;
};

/**
 * Adds a lead. With an owner, the owner is told; without one, everyone who
 * works leads is, the same as for a website enquiry.
 */
export async function createLead(actor: OpActor, input: NewLead): Promise<OpResult<{ id: string; name: string }>> {
  const name = clip(input.name, 120);
  if (!name) return no("A lead needs a name.");
  const email = clip(input.email, 200).toLowerCase();
  if (email && !EMAIL.test(email)) return no(`"${email}" is not a valid email address.`);
  let ownerId = input.ownerId ?? null;
  if (ownerId) {
    const allowed = await activeUserIdsWhere(canUseSales);
    if (!allowed.includes(ownerId)) ownerId = null;
  }
  const source = clip(input.source, 80);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(leads)
      .values({ name, email, phone: clip(input.phone, 40), companyName: clip(input.companyName, 120), source, message: clip(input.message, 5000), ownerId, createdBy: actor.id })
      .returning({ id: leads.id });
    await writeAudit(
      { actorId: actor.id, action: "lead.create", entityType: "lead", entityId: row.id, summary: `added the lead ${name}`, origin: actor.origin, via: actor.id ? undefined : actor.name },
      tx,
    );
    const team = ownerId ? [ownerId] : await activeUserIdsWhere((role) => can(role, "contacts"), tx);
    await notify(
      { userIds: team, actorId: actor.id, event: "lead_assigned", module: "sales", title: ownerId ? `New lead for you: ${name}` : `New lead${source ? ` from ${source}` : ""}: ${name}`, link: `/sales/leads/${row.id}` },
      tx,
    );
    return row.id;
  });
  return { ok: true, value: { id, name } };
}

export type NewDeal = { title: string; clientId?: string | null; amount?: number; ownerId?: string | null; source?: string; leadId?: string | null };

/** Opens a deal in the first stage of the pipeline. */
export async function createDeal(actor: OpActor, input: NewDeal): Promise<OpResult<{ id: string; ref: string }>> {
  const title = clip(input.title, 160);
  if (!title) return no("A deal needs a name.");
  const amount = Math.round(input.amount ?? 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e13) return no("The deal value is not a valid amount.");
  const [stage] = await db.select({ id: pipelineStages.id }).from(pipelineStages).orderBy(asc(pipelineStages.position)).limit(1);
  if (!stage) return no("The pipeline has no stages. Add one under Admin, Sales settings.");
  let ownerId = input.ownerId ?? null;
  if (ownerId) {
    const allowed = await activeUserIdsWhere(canUseSales);
    if (!allowed.includes(ownerId)) ownerId = null;
  }
  let clientId = input.clientId ?? null;
  if (clientId) {
    const [company] = await db.select({ id: clients.id }).from(clients).where(eq(clients.id, clientId)).limit(1);
    if (!company) clientId = null;
  }
  const created = await db.transaction(async (tx) => {
    const [ws] = await tx
      .update(workspace)
      .set({ dealSeq: sql`${workspace.dealSeq} + 1` })
      .where(eq(workspace.id, 1))
      .returning({ n: workspace.dealSeq });
    if (!ws) return null;
    const [end] = await tx
      .select({ max: sql<number>`coalesce(max(${deals.position}), 0)` })
      .from(deals)
      .where(and(eq(deals.stageId, stage.id), eq(deals.status, "open")));
    const [row] = await tx
      .insert(deals)
      .values({ title, clientId, amount, ownerId, stageId: stage.id, number: ws.n, source: clip(input.source, 80), leadId: input.leadId ?? null, position: (end?.max ?? 0) + 1000, createdBy: actor.id })
      .returning({ id: deals.id });
    const ref = dealRef(ws.n);
    await writeAudit({ actorId: actor.id, action: "deal.create", entityType: "deal", entityId: row.id, summary: `created the deal ${ref} ${title}`, origin: actor.origin, via: actor.id ? undefined : actor.name }, tx);
    if (ownerId) {
      await notify({ userIds: [ownerId], actorId: actor.id, event: "assigned", module: "sales", title: `You own the deal ${ref} ${title}`, link: `/sales/deals/${row.id}` }, tx);
    }
    return { id: row.id, ref };
  });
  if (!created) return no("The workspace has not been set up.");
  return { ok: true, value: created };
}

/** Starts a draft invoice with one line. Nothing is issued: a person checks and issues it. */
export async function createDraftInvoice(
  actor: OpActor,
  input: { clientId: string; projectId?: string | null; description: string; amount: number },
): Promise<OpResult<{ id: string }>> {
  const description = clip(input.description, 300);
  if (!description) return no("The invoice line needs a description.");
  const amount = Math.round(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e13) return no("The invoice amount must be above zero.");
  const [company] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(and(eq(clients.id, input.clientId), isNull(clients.archivedAt)))
    .limit(1);
  if (!company) return no("That client no longer exists.");
  let projectId = input.projectId ?? null;
  if (projectId) {
    const [project] = await db.select({ clientId: projects.clientId }).from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project || (project.clientId && project.clientId !== company.id)) projectId = null;
  }
  const [ws] = await db.select({ taxBp: workspace.defaultTaxBp }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  const line = { description, quantity: 100, unitPrice: amount };
  const totals = computeTotals([line], ws?.taxBp ?? 0);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(invoices)
      .values({ clientId: company.id, projectId, taxBp: ws?.taxBp ?? 0, subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total, createdBy: actor.id })
      .returning({ id: invoices.id });
    await tx.insert(lineItems).values({ invoiceId: row.id, ...line, amount: totals.amounts[0], position: 0 });
    await writeAudit({ actorId: actor.id, action: "invoice.create", entityType: "invoice", entityId: row.id, summary: "started a draft invoice", origin: actor.origin, via: actor.id ? undefined : actor.name }, tx);
    return row.id;
  });
  return { ok: true, value: { id } };
}
