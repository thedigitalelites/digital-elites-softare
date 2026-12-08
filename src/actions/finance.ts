"use server";

import { and, eq, isNull, lte, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, type Tx } from "@/db/client";
import {
  clients,
  deals,
  expenses,
  invoices,
  lineItems,
  payments,
  projects,
  quotes,
  timeEntries,
  workspace,
} from "@/db/schema";
import { can } from "@/lib/access";
import { activeUserIdsWhere } from "@/lib/role-data";
import { audit, emitEvent, notify } from "@/lib/audit";
import { requireCan, requireStaff } from "@/lib/auth";
import {
  computeTotals,
  documentNumber,
  minutesToQuantity,
  parseLines,
  parseTaxRate,
  type Line,
} from "@/lib/finance";
import { unbilledTimeByTask, unbilledTimeFilter } from "@/lib/finance-data";
import { fail, firstIssue, formValues, zId, zName, zOptionalDate, zOptionalId, type FormState } from "@/lib/forms";
import { addDays, isIsoDate, todayInZone } from "@/lib/format";
import { formatMoney, parseMoney } from "@/lib/money";

// Shared pieces ----------------------------------------------------------------

const zOpt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters.`)
    .optional()
    .transform((v) => v ?? "");
const zOptId = zOptionalId.optional().transform((v) => v ?? null);
const zOptDate = zOptionalDate.optional().transform((v) => v ?? null);

async function settings() {
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws) throw new Error("The workspace has not been set up.");
  return ws;
}

/** Reads the line rows and tax rate that every quote and invoice form posts. */
function readDocument(formData: FormData): { lines: Line[]; taxBp: number } | { error: string } {
  const all = (name: string) => formData.getAll(name).map((v) => (typeof v === "string" ? v : ""));
  const parsed = parseLines(all("description"), all("quantity"), all("unitPrice"));
  if ("error" in parsed) return parsed;
  const taxBp = parseTaxRate(String(formData.get("taxRate") ?? ""));
  if (taxBp === null) return { error: "Enter the tax rate as a percentage from 0 to 100, for example 17.5." };
  return { lines: parsed.lines, taxBp };
}

async function replaceLines(tx: Tx, owner: { invoiceId: string } | { quoteId: string }, lines: Line[], amounts: number[]) {
  await tx.delete(lineItems).where("invoiceId" in owner ? eq(lineItems.invoiceId, owner.invoiceId) : eq(lineItems.quoteId, owner.quoteId));
  if (lines.length > 0) {
    await tx.insert(lineItems).values(lines.map((line, position) => ({ ...owner, ...line, amount: amounts[position], position })));
  }
}

async function companyExists(clientId: string): Promise<{ name: string } | null> {
  const [row] = await db
    .select({ name: clients.name })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.archivedAt)))
    .limit(1);
  return row ?? null;
}

/** Everyone whose role lets them decide expense claims. */
function financeUserIds(tx: Tx): Promise<string[]> {
  return activeUserIdsWhere((role) => can(role, "expenses", "approve"), tx);
}

// Invoices ---------------------------------------------------------------------

export async function createInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("invoices", "create");
  const parsed = z.object({ clientId: zId, projectId: zOptId }).safeParse(formValues(formData));
  if (!parsed.success) return fail("Choose who the invoice is for.");
  const { clientId, projectId } = parsed.data;
  if (!(await companyExists(clientId))) return fail("That client no longer exists.");
  if (projectId) {
    const [project] = await db.select({ clientId: projects.clientId }).from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) return fail("That project no longer exists.");
    if (project.clientId && project.clientId !== clientId) return fail("That project belongs to a different client.");
  }
  const ws = await settings();
  const [row] = await db
    .insert(invoices)
    .values({ clientId, projectId, taxBp: ws.defaultTaxBp, createdBy: user.id })
    .returning({ id: invoices.id });
  await audit({ actorId: user.id, action: "invoice.create", entityType: "invoice", entityId: row.id, summary: "started a draft invoice" });
  redirect(`/finance/invoices/${row.id}`);
}

/**
 * Builds a draft invoice from a project's billable time that has not been
 * invoiced: one line per task, hours at the given rate. The time entries are
 * tied to the invoice in the same transaction, so nothing is billed twice.
 */
export async function createInvoiceFromTimeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("invoices", "create");
  const parsed = z.object({ projectId: zId, rate: z.string(), through: zOptDate }).safeParse(formValues(formData));
  if (!parsed.success) return fail("Choose a project to invoice.");
  const { projectId, through } = parsed.data;
  const rate = parseMoney(parsed.data.rate);
  if (rate === null || rate === 0) return fail("Enter the hourly rate as a number above zero, for example 85.");
  const [project] = await db
    .select({ id: projects.id, name: projects.name, key: projects.key, clientId: projects.clientId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return fail("That project no longer exists.");
  if (!project.clientId) return fail("Give the project a client first, so there is someone to invoice.");
  const clientId = project.clientId;
  const ws = await settings();

  const invoiceId = await db.transaction(async (tx) => {
    const rows = await unbilledTimeByTask(projectId, through, tx);
    const lines: Line[] = rows
      .map((r) => ({
        description: r.number !== null && r.title ? `${project.key}-${r.number} ${r.title}`.slice(0, 300) : "Time not linked to a task",
        quantity: minutesToQuantity(r.minutes),
        unitPrice: rate,
      }))
      .filter((l) => l.quantity > 0);
    if (lines.length === 0) return null;
    const totals = computeTotals(lines, ws.defaultTaxBp);
    const [invoice] = await tx
      .insert(invoices)
      .values({ clientId, projectId, taxBp: ws.defaultTaxBp, subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total, createdBy: user.id })
      .returning({ id: invoices.id });
    await replaceLines(tx, { invoiceId: invoice.id }, lines, totals.amounts);
    await tx
      .update(timeEntries)
      .set({ invoiceId: invoice.id })
      .where(and(unbilledTimeFilter, eq(timeEntries.projectId, projectId), through ? lte(timeEntries.workDate, through) : undefined));
    await tx.update(projects).set({ hourlyRate: rate }).where(eq(projects.id, projectId));
    await audit(
      { actorId: user.id, action: "invoice.from_time", entityType: "invoice", entityId: invoice.id, summary: `started a draft invoice from tracked time on ${project.name}` },
      tx,
    );
    return invoice.id;
  });
  if (!invoiceId) return fail("There is no unbilled time on that project for the dates chosen.");
  redirect(`/finance/invoices/${invoiceId}`);
}

export async function saveInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("invoices", "edit");
  const parsed = z
    .object({ id: zId, clientId: zId, projectId: zOptId, issueDate: zOptDate, dueDate: zOptDate, notes: zOpt(2000) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, ...values } = parsed.data;
  const document = readDocument(formData);
  if ("error" in document) return fail(document.error);
  if (values.issueDate && values.dueDate && values.dueDate < values.issueDate) return fail("The due date cannot be before the invoice date.");
  if (!(await companyExists(values.clientId))) return fail("That client no longer exists.");
  const totals = computeTotals(document.lines, document.taxBp);

  const problem = await db.transaction(async (tx) => {
    const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, id)).for("update").limit(1);
    if (!invoice) return "That invoice no longer exists.";
    if (invoice.status !== "draft") return "An issued invoice cannot be changed. Void it and issue a new one instead.";
    await tx
      .update(invoices)
      .set({ ...values, taxBp: document.taxBp, subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total, updatedAt: new Date() })
      .where(eq(invoices.id, id));
    await replaceLines(tx, { invoiceId: id }, document.lines, totals.amounts);
    return null;
  });
  if (problem) return fail(problem);
  await audit({ actorId: user.id, action: "invoice.update", entityType: "invoice", entityId: id, summary: "edited a draft invoice" });
  refresh();
  return { ok: "Draft saved." };
}

/** Gives the draft its number and dates and locks it. From here it can only be paid or voided. */
export async function issueInvoiceAction(invoiceId: string): Promise<FormState> {
  const user = await requireCan("invoices", "edit");
  if (!zId.safeParse(invoiceId).success) return fail("That invoice could not be found.");
  const result = await db.transaction(async (tx): Promise<{ error: string } | { label: string }> => {
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update").limit(1);
    if (!invoice) return { error: "That invoice no longer exists." };
    if (invoice.status !== "draft") return { error: "This invoice has already been issued." };
    const [{ n: lineCount }] = await tx.select({ n: sql<number>`count(*)::int` }).from(lineItems).where(eq(lineItems.invoiceId, invoiceId));
    if (lineCount === 0 || invoice.total <= 0) return { error: "Add at least one line, with a total above zero, and save the draft before issuing it." };

    // The number comes from a counter updated in this transaction, so issued numbers have no gaps or repeats.
    const [ws] = await tx
      .update(workspace)
      .set({ invoiceSeq: sql`${workspace.invoiceSeq} + 1` })
      .where(eq(workspace.id, 1))
      .returning({ n: workspace.invoiceSeq, prefix: workspace.invoicePrefix, terms: workspace.paymentTermsDays, timezone: workspace.timezone });
    if (!ws) return { error: "The workspace has not been set up." };
    const issueDate = invoice.issueDate ?? todayInZone(ws.timezone);
    const dueDate = invoice.dueDate && invoice.dueDate >= issueDate ? invoice.dueDate : addDays(issueDate, ws.terms);
    await tx.update(invoices).set({ status: "sent", number: ws.n, issueDate, dueDate, updatedAt: new Date() }).where(eq(invoices.id, invoiceId));
    // Invoicing a prospect means the work is real: it is a client now.
    await tx.update(clients).set({ lifecycle: "client" }).where(and(eq(clients.id, invoice.clientId), eq(clients.lifecycle, "prospect")));
    const label = documentNumber(ws.prefix, ws.n);
    await audit(
      { actorId: user.id, action: "invoice.issue", entityType: "invoice", entityId: invoiceId, summary: `issued invoice ${label}`, meta: { total: invoice.total }, changes: { status: ["draft", "sent"] } },
      tx,
    );
    return { label };
  });
  if ("error" in result) return fail(result.error);
  refresh();
  return { ok: `Issued as ${result.label}.` };
}

export async function recordPaymentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("invoices", "edit");
  const parsed = z
    .object({ invoiceId: zId, amount: z.string(), paidOn: z.string(), method: zOpt(40), reference: zOpt(120) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { invoiceId, paidOn, method, reference } = parsed.data;
  const amount = parseMoney(parsed.data.amount);
  if (amount === null || amount === 0) return fail("Enter the amount received as a number above zero.");
  if (!isIsoDate(paidOn)) return fail("Enter the date the payment was received.");
  const ws = await settings();
  if (paidOn > todayInZone(ws.timezone)) return fail("The payment date cannot be in the future.");

  const result = await db.transaction(async (tx): Promise<{ error: string } | { paidInFull: boolean }> => {
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update").limit(1);
    if (!invoice) return { error: "That invoice no longer exists." };
    if (invoice.status !== "sent") return { error: "Payments can only be recorded on an issued, unpaid invoice." };
    const owed = invoice.total - invoice.amountPaid;
    if (amount > owed) return { error: `That is more than the ${formatMoney(owed, ws.currency)} still owed on this invoice.` };
    await tx.insert(payments).values({ invoiceId, amount, paidOn, method, reference, createdBy: user.id });
    const paidInFull = amount === owed;
    await tx
      .update(invoices)
      .set({ amountPaid: invoice.amountPaid + amount, status: paidInFull ? "paid" : "sent", paidAt: paidInFull ? new Date() : null, updatedAt: new Date() })
      .where(eq(invoices.id, invoiceId));
    await audit(
      {
        actorId: user.id,
        action: "payment.record",
        entityType: "payment",
        entityId: invoiceId,
        summary: `recorded a payment of ${formatMoney(amount, ws.currency)} on invoice ${documentNumber(ws.invoicePrefix, invoice.number ?? 0)}`,
        data: { amount, paid_on: paidOn, method, reference },
      },
      tx,
    );
    await emitEvent(
      {
        type: "invoice.updated",
        entityType: "invoice",
        entityId: invoiceId,
        actorId: user.id,
        payload: { summary: paidInFull ? "paid in full" : "part paid", changes: paidInFull ? { status: ["sent", "paid"] } : { amount_paid: [invoice.amountPaid, invoice.amountPaid + amount] } },
      },
      tx,
    );
    // Whoever raised the invoice hears that money came in.
    if (invoice.createdBy) {
      await notify(
        {
          userIds: [invoice.createdBy],
          actorId: user.id,
          event: "payment_received",
          module: "finance",
          title: `Payment of ${formatMoney(amount, ws.currency)} received on invoice ${documentNumber(ws.invoicePrefix, invoice.number ?? 0)}`,
          link: `/finance/invoices/${invoiceId}`,
        },
        tx,
      );
    }
    return { paidInFull };
  });
  if ("error" in result) return fail(result.error);
  refresh();
  return { ok: result.paidInFull ? "Payment recorded. The invoice is paid in full." : "Payment recorded." };
}

export async function deletePaymentAction(paymentId: string): Promise<FormState> {
  const user = await requireCan("invoices", "delete");
  if (!zId.safeParse(paymentId).success) return fail("That payment could not be found.");
  const problem = await db.transaction(async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
    if (!payment) return "That payment no longer exists.";
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, payment.invoiceId)).for("update").limit(1);
    if (!invoice || invoice.status === "void") return "That payment can no longer be removed.";
    await tx.delete(payments).where(eq(payments.id, paymentId));
    await tx
      .update(invoices)
      .set({ amountPaid: Math.max(invoice.amountPaid - payment.amount, 0), status: "sent", paidAt: null, updatedAt: new Date() })
      .where(eq(invoices.id, invoice.id));
    await audit({ actorId: user.id, action: "payment.delete", entityType: "payment", entityId: invoice.id, summary: "removed a payment from an invoice", meta: { amount: payment.amount } }, tx);
    return null;
  });
  if (problem) return fail(problem);
  refresh();
  return { ok: "Payment removed." };
}

/** Cancels an issued invoice. Its number stays used, and any tracked time on it can be billed again. */
export async function voidInvoiceAction(invoiceId: string): Promise<FormState> {
  const user = await requireCan("invoices", "edit");
  if (!zId.safeParse(invoiceId).success) return fail("That invoice could not be found.");
  const problem = await db.transaction(async (tx) => {
    const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update").limit(1);
    if (!invoice) return "That invoice no longer exists.";
    if (invoice.status === "draft") return "A draft is deleted, not voided.";
    if (invoice.status === "void") return "This invoice is already void.";
    if (invoice.amountPaid > 0) return "Remove the payments recorded on this invoice before voiding it.";
    await tx.update(invoices).set({ status: "void", voidedAt: new Date(), updatedAt: new Date() }).where(eq(invoices.id, invoiceId));
    await tx.update(timeEntries).set({ invoiceId: null }).where(eq(timeEntries.invoiceId, invoiceId));
    await audit({ actorId: user.id, action: "invoice.void", entityType: "invoice", entityId: invoiceId, summary: "voided an invoice", meta: { number: invoice.number }, changes: { status: [invoice.status, "void"] } }, tx);
    return null;
  });
  if (problem) return fail(problem);
  refresh();
  return { ok: "Invoice voided." };
}

export async function deleteInvoiceAction(invoiceId: string): Promise<FormState> {
  const user = await requireCan("invoices", "delete");
  if (!zId.safeParse(invoiceId).success) return fail("That invoice could not be found.");
  const problem = await db.transaction(async (tx) => {
    const [invoice] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, invoiceId)).for("update").limit(1);
    if (!invoice) return "That invoice no longer exists.";
    if (invoice.status !== "draft") return "Only a draft can be deleted. Void an issued invoice instead.";
    await tx.update(timeEntries).set({ invoiceId: null }).where(eq(timeEntries.invoiceId, invoiceId));
    await tx.delete(invoices).where(eq(invoices.id, invoiceId));
    await audit({ actorId: user.id, action: "invoice.delete", entityType: "invoice", entityId: invoiceId, summary: "deleted a draft invoice" }, tx);
    return null;
  });
  if (problem) return fail(problem);
  redirect("/finance");
}

// Quotes -----------------------------------------------------------------------

export async function createQuoteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("quotes", "create");
  const parsed = z.object({ clientId: zId, title: zName("A title", 160), dealId: zOptId }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { clientId, title } = parsed.data;
  if (!(await companyExists(clientId))) return fail("That company no longer exists.");
  // Only someone who can see deals may tie a quote to one or copy its value.
  const dealId = can(user, "deals") ? parsed.data.dealId : null;
  const [deal] = dealId ? await db.select({ id: deals.id, title: deals.title, amount: deals.amount }).from(deals).where(eq(deals.id, dealId)).limit(1) : [];
  const ws = await settings();
  const today = todayInZone(ws.timezone);

  const quoteId = await db.transaction(async (tx) => {
    const [seq] = await tx.update(workspace).set({ quoteSeq: sql`${workspace.quoteSeq} + 1` }).where(eq(workspace.id, 1)).returning({ n: workspace.quoteSeq });
    const lines: Line[] = deal && deal.amount > 0 ? [{ description: deal.title, quantity: 100, unitPrice: deal.amount }] : [];
    const totals = computeTotals(lines, ws.defaultTaxBp);
    const [quote] = await tx
      .insert(quotes)
      .values({
        number: seq.n,
        title,
        clientId,
        dealId: deal?.id ?? null,
        issueDate: today,
        validUntil: addDays(today, 30),
        taxBp: ws.defaultTaxBp,
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        total: totals.total,
        createdBy: user.id,
      })
      .returning({ id: quotes.id });
    await replaceLines(tx, { quoteId: quote.id }, lines, totals.amounts);
    await audit({ actorId: user.id, action: "quote.create", entityType: "quote", entityId: quote.id, summary: `created quote ${documentNumber(ws.quotePrefix, seq.n)} ${title}` }, tx);
    return quote.id;
  });
  redirect(`/quotes/${quoteId}`);
}

export async function saveQuoteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("quotes", "edit");
  const parsed = z
    .object({ id: zId, title: zName("A title", 160), clientId: zId, issueDate: zOptDate, validUntil: zOptDate, notes: zOpt(2000) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, issueDate, ...values } = parsed.data;
  if (!issueDate) return fail("Give the quote a date.");
  if (values.validUntil && values.validUntil < issueDate) return fail("The valid-until date cannot be before the quote date.");
  const document = readDocument(formData);
  if ("error" in document) return fail(document.error);
  if (!(await companyExists(values.clientId))) return fail("That company no longer exists.");
  const totals = computeTotals(document.lines, document.taxBp);

  const problem = await db.transaction(async (tx) => {
    const [quote] = await tx.select({ status: quotes.status }).from(quotes).where(eq(quotes.id, id)).for("update").limit(1);
    if (!quote) return "That quote no longer exists.";
    if (quote.status !== "draft") return "Reopen the quote as a draft before changing it.";
    await tx
      .update(quotes)
      .set({ ...values, issueDate, taxBp: document.taxBp, subtotal: totals.subtotal, taxAmount: totals.taxAmount, total: totals.total, updatedAt: new Date() })
      .where(eq(quotes.id, id));
    await replaceLines(tx, { quoteId: id }, document.lines, totals.amounts);
    return null;
  });
  if (problem) return fail(problem);
  await audit({ actorId: user.id, action: "quote.update", entityType: "quote", entityId: id, summary: `edited the quote ${values.title}` });
  refresh();
  return { ok: "Quote saved." };
}

const QUOTE_MOVES: Record<string, string[]> = {
  draft: ["sent"],
  sent: ["accepted", "declined", "draft"],
  accepted: ["draft"],
  declined: ["draft"],
};

export async function setQuoteStatusAction(quoteId: string, status: string): Promise<FormState> {
  const user = await requireCan("quotes", "edit");
  const next = z.enum(["draft", "sent", "accepted", "declined"]).safeParse(status);
  if (!zId.safeParse(quoteId).success || !next.success) return fail("That quote could not be updated.");
  const problem = await db.transaction(async (tx) => {
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update").limit(1);
    if (!quote) return "That quote no longer exists.";
    if (!QUOTE_MOVES[quote.status]?.includes(next.data)) return "That change is not possible from the quote's current status.";
    if (quote.invoiceId) return "This quote has been invoiced and can no longer change.";
    if (next.data === "sent" && quote.total <= 0) return "Add at least one line with a value and save the quote before marking it sent.";
    await tx.update(quotes).set({ status: next.data, updatedAt: new Date() }).where(eq(quotes.id, quoteId));
    await audit({ actorId: user.id, action: `quote.${next.data}`, entityType: "quote", entityId: quoteId, summary: `marked the quote ${quote.title} as ${next.data}` }, tx);
    return null;
  });
  if (problem) return fail(problem);
  refresh();
  return {};
}

/** Copies an accepted quote into a draft invoice. Needs Finance access, unlike the rest of quoting. */
export async function quoteToInvoiceAction(quoteId: string): Promise<FormState> {
  const user = await requireCan("invoices", "create");
  if (!zId.safeParse(quoteId).success) return fail("That quote could not be found.");
  const result = await db.transaction(async (tx): Promise<{ error: string } | { invoiceId: string }> => {
    const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update").limit(1);
    if (!quote) return { error: "That quote no longer exists." };
    if (quote.status !== "accepted") return { error: "Only an accepted quote can be invoiced." };
    if (quote.invoiceId) return { error: "This quote already has an invoice." };
    const lines = await tx.select().from(lineItems).where(eq(lineItems.quoteId, quoteId)).orderBy(lineItems.position);
    const [deal] = quote.dealId ? await tx.select({ projectId: deals.projectId }).from(deals).where(eq(deals.id, quote.dealId)).limit(1) : [];
    const [invoice] = await tx
      .insert(invoices)
      .values({
        clientId: quote.clientId,
        projectId: deal?.projectId ?? null,
        notes: quote.notes,
        taxBp: quote.taxBp,
        subtotal: quote.subtotal,
        taxAmount: quote.taxAmount,
        total: quote.total,
        createdBy: user.id,
      })
      .returning({ id: invoices.id });
    if (lines.length > 0) {
      await tx.insert(lineItems).values(
        lines.map((l) => ({ invoiceId: invoice.id, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount, position: l.position })),
      );
    }
    await tx.update(quotes).set({ invoiceId: invoice.id, updatedAt: new Date() }).where(eq(quotes.id, quoteId));
    await audit({ actorId: user.id, action: "quote.invoice", entityType: "quote", entityId: quoteId, summary: `started an invoice from the quote ${quote.title}` }, tx);
    return { invoiceId: invoice.id };
  });
  if ("error" in result) return fail(result.error);
  redirect(`/finance/invoices/${result.invoiceId}`);
}

export async function deleteQuoteAction(quoteId: string): Promise<FormState> {
  const user = await requireCan("quotes", "delete");
  if (!zId.safeParse(quoteId).success) return fail("That quote could not be found.");
  const [row] = await db.delete(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.status, "draft"))).returning({ title: quotes.title });
  if (!row) return fail("Only a draft quote can be deleted. Reopen it as a draft first.");
  await audit({ actorId: user.id, action: "quote.delete", entityType: "quote", entityId: quoteId, summary: `deleted the draft quote ${row.title}` });
  redirect("/quotes");
}

// Expenses ---------------------------------------------------------------------

export async function submitExpenseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireStaff();
  const parsed = z
    .object({ spentOn: z.string(), category: zName("A category", 60), vendor: zOpt(120), description: zOpt(500), amount: z.string(), projectId: zOptId })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { spentOn, projectId, ...values } = parsed.data;
  const amount = parseMoney(parsed.data.amount);
  if (amount === null || amount === 0) return fail("Enter the amount as a number above zero.");
  const ws = await settings();
  if (!isIsoDate(spentOn)) return fail("Enter the date the money was spent.");
  if (spentOn > todayInZone(ws.timezone)) return fail("The date cannot be in the future.");
  if (projectId) {
    const [project] = await db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) return fail("That project no longer exists.");
  }
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(expenses)
      .values({ ...values, amount, spentOn, projectId, userId: user.id })
      .returning({ id: expenses.id });
    await audit(
      { actorId: user.id, action: "expense.submit", entityType: "expense", entityId: row.id, summary: `submitted an expense of ${formatMoney(amount, ws.currency)} for ${values.category}` },
      tx,
    );
    await notify(
      { userIds: await financeUserIds(tx), actorId: user.id, event: "approval_needed", module: "finance", title: `${user.name} submitted an expense of ${formatMoney(amount, ws.currency)}`, link: "/expenses?show=pending" },
      tx,
    );
  });
  refresh();
  return { ok: "Expense submitted for approval." };
}

export async function decideExpenseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("expenses", "approve");
  const parsed = z.object({ id: zId, decision: z.enum(["approved", "rejected"]), note: zOpt(300) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, decision, note } = parsed.data;
  if (decision === "rejected" && !note) return fail("Say why the expense is rejected, so the person knows what to fix.");
  const ws = await settings();
  const problem = await db.transaction(async (tx) => {
    const [expense] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update").limit(1);
    if (!expense) return "That expense no longer exists.";
    if (expense.status !== "submitted") return "This expense has already been decided.";
    // Nobody signs off their own spending, except the owner, who has nobody above them.
    if (expense.userId === user.id && user.role !== "owner") return "Someone else has to decide your own expense.";
    await tx.update(expenses).set({ status: decision, decidedBy: user.id, decidedAt: new Date(), decisionNote: note }).where(eq(expenses.id, id));
    await audit({ actorId: user.id, action: `expense.${decision}`, entityType: "expense", entityId: id, summary: `${decision} an expense of ${formatMoney(expense.amount, ws.currency)}`, changes: { status: ["submitted", decision] } }, tx);
    await notify(
      { userIds: [expense.userId], actorId: user.id, event: "approval_decided", module: "finance", title: `Your expense of ${formatMoney(expense.amount, ws.currency)} was ${decision}`, link: "/expenses" },
      tx,
    );
    return null;
  });
  if (problem) return fail(problem);
  refresh();
  return { ok: decision === "approved" ? "Approved." : "Rejected." };
}

/** People withdraw their own claims while they are still waiting. Finance can remove any. */
export async function deleteExpenseAction(expenseId: string): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(expenseId).success) return fail("That expense could not be found.");
  const deleted = await db
    .delete(expenses)
    .where(and(eq(expenses.id, expenseId), can(user, "expenses", "delete") ? undefined : and(eq(expenses.userId, user.id), eq(expenses.status, "submitted"))))
    .returning({ id: expenses.id });
  if (deleted.length === 0) return fail("You can only withdraw your own expenses while they are waiting for approval.");
  await audit({ actorId: user.id, action: "expense.delete", entityType: "expense", entityId: expenseId, summary: "removed an expense" });
  refresh();
  return {};
}

// Settings and billing details ----------------------------------------------------

export async function updateFinanceSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z
    .object({
      legalName: zOpt(160),
      address: zOpt(500),
      taxId: zOpt(60),
      taxLabel: zName("The name of the tax", 20),
      taxRate: z.string(),
      paymentTermsDays: z.string().trim().regex(/^\d{1,3}$/, "Enter payment terms as a number of days, for example 14."),
      invoicePrefix: zOpt(10),
      quotePrefix: zOpt(10),
      invoiceFooter: zOpt(1000),
      defaultHourlyRate: z.string(),
    })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { taxRate, paymentTermsDays, defaultHourlyRate, ...values } = parsed.data;
  const defaultTaxBp = parseTaxRate(taxRate);
  if (defaultTaxBp === null) return fail("Enter the tax rate as a percentage from 0 to 100, for example 17.5.");
  const rate = defaultHourlyRate.trim() === "" ? 0 : parseMoney(defaultHourlyRate);
  if (rate === null) return fail("Enter the hourly rate as a number, for example 85.");
  if (!/^[A-Za-z0-9/-]*$/.test(values.invoicePrefix) || !/^[A-Za-z0-9/-]*$/.test(values.quotePrefix)) {
    return fail("Number prefixes can use letters, digits, hyphens and slashes.");
  }
  await db
    .update(workspace)
    .set({ ...values, defaultTaxBp, paymentTermsDays: Number(paymentTermsDays), defaultHourlyRate: rate })
    .where(eq(workspace.id, 1));
  await audit({ actorId: admin.id, action: "workspace.finance", entityType: "workspace", entityId: "1", summary: "updated the finance settings" });
  refresh();
  return { ok: "Settings saved." };
}

export async function updateBillingDetailsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("invoices", "edit");
  const parsed = z
    .object({
      clientId: zId,
      billingAddress: zOpt(500),
      taxId: zOpt(60),
      billingEmail: z
        .string()
        .trim()
        .toLowerCase()
        .max(200)
        .optional()
        .transform((v) => v ?? "")
        .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address."),
    })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { clientId, ...values } = parsed.data;
  const [row] = await db.update(clients).set(values).where(eq(clients.id, clientId)).returning({ name: clients.name });
  if (!row) return fail("That client no longer exists.");
  await audit({ actorId: user.id, action: "client.billing", entityType: "client", entityId: clientId, summary: `updated billing details for ${row.name}` });
  refresh();
  return { ok: "Billing details saved." };
}
