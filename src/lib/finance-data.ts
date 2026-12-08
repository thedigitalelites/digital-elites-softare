/**
 * Read side of Finance. Every function takes the signed-in user and checks
 * access itself: invoices, payments and reports need Finance access, quotes
 * need Sales or Finance, expenses are limited to their owner unless the
 * reader has Finance access, and client users only ever get their own
 * issued invoices.
 */
import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import {
  clients,
  deals,
  expenses,
  invoices,
  lineItems,
  payments,
  projects,
  quotes,
  tasks,
  timeEntries,
  users,
  type QuoteStatus,
} from "@/db/schema";
import { assertCan, can, canUseQuotes, clientCan, isStaff } from "./access";
import type { SessionUser } from "./auth";
import { addDays } from "./format";
import { ageReceivables, balanceDue, lineAmount, marginPercent, minutesToQuantity, monthsEndingAt } from "./finance";

function assertFinance(user: SessionUser): void {
  assertCan(user, "invoices");
}

function assertQuotes(user: SessionUser): void {
  if (!canUseQuotes(user)) throw new Error("This role does not open quotes.");
}

// Pickers --------------------------------------------------------------------

/** Companies a document can be addressed to. Quotes may go to prospects; invoices may too, and issuing one makes the prospect a client. */
export async function listBillableCompanies(user: SessionUser) {
  if (!canUseQuotes(user) && !can(user, "invoices")) throw new Error("This role does not open quotes or invoices.");
  return db
    .select({ id: clients.id, name: clients.name, lifecycle: clients.lifecycle })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name));
}

export async function listProjectOptions(user: SessionUser) {
  if (!isStaff(user.role)) return [];
  return db
    .select({ id: projects.id, name: projects.name, clientId: projects.clientId })
    .from(projects)
    .where(isNull(projects.archivedAt))
    .orderBy(asc(projects.name));
}

// Invoices -------------------------------------------------------------------

export type InvoiceFilter = "all" | "draft" | "unpaid" | "overdue" | "paid" | "void";
export type InvoiceRow = Awaited<ReturnType<typeof listInvoices>>[number];

const invoiceColumns = {
  id: invoices.id,
  number: invoices.number,
  status: invoices.status,
  clientId: invoices.clientId,
  clientName: clients.name,
  projectId: invoices.projectId,
  projectName: projects.name,
  issueDate: invoices.issueDate,
  dueDate: invoices.dueDate,
  subtotal: invoices.subtotal,
  taxAmount: invoices.taxAmount,
  total: invoices.total,
  amountPaid: invoices.amountPaid,
  createdAt: invoices.createdAt,
};

function invoiceFilter(filter: InvoiceFilter, today: string): SQL | undefined {
  if (filter === "draft") return eq(invoices.status, "draft");
  if (filter === "unpaid") return eq(invoices.status, "sent");
  if (filter === "overdue") return and(eq(invoices.status, "sent"), lt(invoices.dueDate, today));
  if (filter === "paid") return eq(invoices.status, "paid");
  if (filter === "void") return eq(invoices.status, "void");
  return undefined;
}

export async function listInvoices(
  user: SessionUser,
  opts: { filter?: InvoiceFilter; clientId?: string; projectId?: string; today: string },
) {
  assertFinance(user);
  return db
    .select(invoiceColumns)
    .from(invoices)
    .innerJoin(clients, eq(invoices.clientId, clients.id))
    .leftJoin(projects, eq(invoices.projectId, projects.id))
    .where(
      and(
        invoiceFilter(opts.filter ?? "all", opts.today),
        opts.clientId ? eq(invoices.clientId, opts.clientId) : undefined,
        opts.projectId ? eq(invoices.projectId, opts.projectId) : undefined,
      ),
    )
    .orderBy(desc(sql`coalesce(${invoices.number}, 2147483647)`), desc(invoices.createdAt))
    .limit(2000);
}

/** Counts and money for the tabs and figures above the invoice list. */
export async function getInvoiceSummary(user: SessionUser, today: string) {
  assertFinance(user);
  const [row] = await db
    .select({
      drafts: sql<number>`count(*) filter (where ${invoices.status} = 'draft')::int`,
      unpaid: sql<number>`count(*) filter (where ${invoices.status} = 'sent')::int`,
      overdue: sql<number>`count(*) filter (where ${invoices.status} = 'sent' and ${invoices.dueDate} < ${today})::int`,
      outstanding: sql<number>`coalesce(sum(${invoices.total} - ${invoices.amountPaid}) filter (where ${invoices.status} = 'sent'), 0)::float8`,
      overdueAmount: sql<number>`coalesce(sum(${invoices.total} - ${invoices.amountPaid}) filter (where ${invoices.status} = 'sent' and ${invoices.dueDate} < ${today}), 0)::float8`,
      draftAmount: sql<number>`coalesce(sum(${invoices.total}) filter (where ${invoices.status} = 'draft'), 0)::float8`,
    })
    .from(invoices);
  return row;
}

async function loadLines(where: SQL) {
  return db
    .select({
      id: lineItems.id,
      description: lineItems.description,
      quantity: lineItems.quantity,
      unitPrice: lineItems.unitPrice,
      amount: lineItems.amount,
    })
    .from(lineItems)
    .where(where)
    .orderBy(asc(lineItems.position));
}

const invoiceDetailColumns = {
  ...invoiceColumns,
  taxBp: invoices.taxBp,
  notes: invoices.notes,
  paidAt: invoices.paidAt,
  voidedAt: invoices.voidedAt,
  clientLifecycle: clients.lifecycle,
  clientContact: clients.contactName,
  clientBillingAddress: clients.billingAddress,
  clientBillingEmail: clients.billingEmail,
  clientTaxId: clients.taxId,
};

async function invoiceDetail(where: SQL) {
  const [invoice] = await db
    .select(invoiceDetailColumns)
    .from(invoices)
    .innerJoin(clients, eq(invoices.clientId, clients.id))
    .leftJoin(projects, eq(invoices.projectId, projects.id))
    .where(where)
    .limit(1);
  if (!invoice) return null;
  const [lines, paid] = await Promise.all([
    loadLines(eq(lineItems.invoiceId, invoice.id)),
    db
      .select({
        id: payments.id,
        amount: payments.amount,
        paidOn: payments.paidOn,
        method: payments.method,
        reference: payments.reference,
        recordedBy: users.name,
      })
      .from(payments)
      .leftJoin(users, eq(payments.createdBy, users.id))
      .where(eq(payments.invoiceId, invoice.id))
      .orderBy(asc(payments.paidOn), asc(payments.createdAt)),
  ]);
  return { invoice, lines, payments: paid };
}

export async function getInvoice(user: SessionUser, id: string) {
  assertFinance(user);
  const found = await invoiceDetail(eq(invoices.id, id));
  if (!found) return null;
  const [[quote], [time]] = await Promise.all([
    db.select({ id: quotes.id, number: quotes.number }).from(quotes).where(eq(quotes.invoiceId, id)).limit(1),
    db
      .select({ minutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int`, entries: sql<number>`count(*)::int` })
      .from(timeEntries)
      .where(eq(timeEntries.invoiceId, id)),
  ]);
  return { ...found, quote: quote ?? null, billedMinutes: time?.minutes ?? 0, billedEntries: time?.entries ?? 0 };
}

/** What a client user may see: invoices addressed to their own company that have been issued. Never drafts or void ones. */
const portalVisible = (clientId: string) => and(eq(invoices.clientId, clientId), inArray(invoices.status, ["sent", "paid"]));

export async function listPortalInvoices(user: SessionUser) {
  if (!clientCan(user, "invoices") || !user.clientId) return [];
  return db
    .select({
      id: invoices.id,
      number: invoices.number,
      status: invoices.status,
      issueDate: invoices.issueDate,
      dueDate: invoices.dueDate,
      total: invoices.total,
      amountPaid: invoices.amountPaid,
      projectName: projects.name,
    })
    .from(invoices)
    .leftJoin(projects, and(eq(invoices.projectId, projects.id), eq(projects.clientVisible, true)))
    .where(portalVisible(user.clientId))
    .orderBy(desc(invoices.number));
}

export async function getPortalInvoice(user: SessionUser, id: string) {
  if (!clientCan(user, "invoices") || !user.clientId) return null;
  const found = await invoiceDetail(and(eq(invoices.id, id), portalVisible(user.clientId))!);
  if (!found) return null;
  // Who on the team recorded a payment, and the name of a project that has not been shared, stay internal.
  return {
    invoice: { ...found.invoice, projectId: null, projectName: null },
    lines: found.lines,
    payments: found.payments.map((p) => ({ id: p.id, amount: p.amount, paidOn: p.paidOn, method: p.method, reference: p.reference })),
  };
}

// Tracked time waiting to be billed -------------------------------------------------

const unbilled = and(
  eq(timeEntries.billable, true),
  isNotNull(timeEntries.endedAt),
  isNull(timeEntries.invoiceId),
  sql`${timeEntries.minutes} > 0`,
);

/** Projects with billable time that has not been invoiced, most hours first. */
export async function listUnbilledProjects(user: SessionUser) {
  assertFinance(user);
  return db
    .select({
      id: projects.id,
      name: projects.name,
      clientId: projects.clientId,
      clientName: clients.name,
      hourlyRate: projects.hourlyRate,
      minutes: sql<number>`sum(${timeEntries.minutes})::int`,
    })
    .from(timeEntries)
    .innerJoin(projects, eq(timeEntries.projectId, projects.id))
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(unbilled)
    .groupBy(projects.id, clients.name)
    .orderBy(desc(sql`sum(${timeEntries.minutes})`));
}

// Quotes ---------------------------------------------------------------------

export type QuoteRow = Awaited<ReturnType<typeof listQuotes>>[number];

export async function listQuotes(
  user: SessionUser,
  opts: { status?: QuoteStatus | "all"; clientId?: string; dealId?: string } = {},
) {
  assertQuotes(user);
  const status = opts.status ?? "all";
  return db
    .select({
      id: quotes.id,
      number: quotes.number,
      title: quotes.title,
      status: quotes.status,
      clientId: quotes.clientId,
      clientName: clients.name,
      issueDate: quotes.issueDate,
      validUntil: quotes.validUntil,
      total: quotes.total,
      invoiceId: quotes.invoiceId,
    })
    .from(quotes)
    .innerJoin(clients, eq(quotes.clientId, clients.id))
    .where(
      and(
        status === "all" ? undefined : eq(quotes.status, status),
        opts.clientId ? eq(quotes.clientId, opts.clientId) : undefined,
        opts.dealId ? eq(quotes.dealId, opts.dealId) : undefined,
      ),
    )
    .orderBy(desc(quotes.number))
    .limit(2000);
}

export async function getQuote(user: SessionUser, id: string) {
  assertQuotes(user);
  const [quote] = await db
    .select({
      id: quotes.id,
      number: quotes.number,
      title: quotes.title,
      status: quotes.status,
      clientId: quotes.clientId,
      clientName: clients.name,
      clientContact: clients.contactName,
      clientBillingAddress: clients.billingAddress,
      clientBillingEmail: clients.billingEmail,
      clientTaxId: clients.taxId,
      dealId: quotes.dealId,
      dealTitle: deals.title,
      dealNumber: deals.number,
      issueDate: quotes.issueDate,
      validUntil: quotes.validUntil,
      notes: quotes.notes,
      taxBp: quotes.taxBp,
      subtotal: quotes.subtotal,
      taxAmount: quotes.taxAmount,
      total: quotes.total,
      invoiceId: quotes.invoiceId,
      invoiceNumber: invoices.number,
    })
    .from(quotes)
    .innerJoin(clients, eq(quotes.clientId, clients.id))
    .leftJoin(deals, eq(quotes.dealId, deals.id))
    .leftJoin(invoices, eq(quotes.invoiceId, invoices.id))
    .where(eq(quotes.id, id))
    .limit(1);
  if (!quote) return null;
  return { quote, lines: await loadLines(eq(lineItems.quoteId, id)) };
}

// Expenses -------------------------------------------------------------------

export type ExpenseRow = Awaited<ReturnType<typeof listExpenses>>[number];

/**
 * "mine" is the reader's own claims and is open to all staff. "pending" and
 * "all" cover everyone's claims and need Finance access.
 */
export async function listExpenses(user: SessionUser, scope: "mine" | "pending" | "all") {
  if (!isStaff(user.role)) return [];
  if (scope !== "mine") assertCan(user, "expenses");
  const where =
    scope === "mine" ? eq(expenses.userId, user.id) : scope === "pending" ? eq(expenses.status, "submitted") : undefined;
  return db
    .select({
      id: expenses.id,
      userId: expenses.userId,
      userName: users.name,
      spentOn: expenses.spentOn,
      category: expenses.category,
      vendor: expenses.vendor,
      description: expenses.description,
      amount: expenses.amount,
      projectId: expenses.projectId,
      projectName: projects.name,
      status: expenses.status,
      decisionNote: expenses.decisionNote,
    })
    .from(expenses)
    .innerJoin(users, eq(expenses.userId, users.id))
    .leftJoin(projects, eq(expenses.projectId, projects.id))
    .where(where)
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
    .limit(1000);
}

export async function countPendingExpenses(user: SessionUser): Promise<number> {
  if (!can(user, "expenses", "approve")) return 0;
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(expenses).where(eq(expenses.status, "submitted"));
  return row?.n ?? 0;
}

// Reports --------------------------------------------------------------------

const REPORT_MONTHS = 6;
const EXPENSE_DAYS = 90;

export async function getFinanceReport(user: SessionUser, today: string, defaultHourlyRate: number) {
  assertCan(user, "finance_reports");
  const first = monthsEndingAt(today, REPORT_MONTHS);
  const from = `${first[0]}-01`;
  const month = (column: AnyColumn) => sql<string>`to_char(${column}, 'YYYY-MM')`;
  const issued = inArray(invoices.status, ["sent", "paid"]);

  const [open, invoicedRows, collectedRows, revenueByProject, timeByProject, unbilledByProject, expenseByProject, projectRows, categoryRows] =
    await Promise.all([
      db
        .select({ clientId: invoices.clientId, clientName: clients.name, total: invoices.total, amountPaid: invoices.amountPaid, dueDate: invoices.dueDate, status: invoices.status })
        .from(invoices)
        .innerJoin(clients, eq(invoices.clientId, clients.id))
        .where(eq(invoices.status, "sent")),
      db
        .select({ month: month(invoices.issueDate).as("m"), net: sql<number>`sum(${invoices.subtotal})::float8`, tax: sql<number>`sum(${invoices.taxAmount})::float8`, n: sql<number>`count(*)::int` })
        .from(invoices)
        .where(and(issued, gte(invoices.issueDate, from)))
        .groupBy(sql`1`),
      db
        .select({ month: month(payments.paidOn).as("m"), amount: sql<number>`sum(${payments.amount})::float8` })
        .from(payments)
        .where(gte(payments.paidOn, from))
        .groupBy(sql`1`),
      db
        .select({ projectId: invoices.projectId, net: sql<number>`sum(${invoices.subtotal})::float8`, paid: sql<number>`sum(${invoices.amountPaid})::float8`, gross: sql<number>`sum(${invoices.total})::float8` })
        .from(invoices)
        .where(and(issued, isNotNull(invoices.projectId)))
        .groupBy(invoices.projectId),
      db
        .select({
          projectId: timeEntries.projectId,
          minutes: sql<number>`sum(${timeEntries.minutes})::int`,
          // Hours times each person's cost rate. People with no rate set count as zero, and are counted so the page can say so.
          cost: sql<number>`coalesce(sum(${timeEntries.minutes} * coalesce(${users.costRate}, 0) / 60.0), 0)::float8`,
          unrated: sql<number>`coalesce(sum(${timeEntries.minutes}) filter (where ${users.costRate} is null), 0)::int`,
        })
        .from(timeEntries)
        .innerJoin(users, eq(timeEntries.userId, users.id))
        .where(isNotNull(timeEntries.endedAt))
        .groupBy(timeEntries.projectId),
      db
        .select({ projectId: timeEntries.projectId, minutes: sql<number>`sum(${timeEntries.minutes})::int` })
        .from(timeEntries)
        .where(unbilled)
        .groupBy(timeEntries.projectId),
      db
        .select({ projectId: expenses.projectId, amount: sql<number>`sum(${expenses.amount})::float8` })
        .from(expenses)
        .where(and(eq(expenses.status, "approved"), isNotNull(expenses.projectId)))
        .groupBy(expenses.projectId),
      db
        .select({ id: projects.id, name: projects.name, clientName: clients.name, hourlyRate: projects.hourlyRate, contractValue: projects.contractValue, archivedAt: projects.archivedAt })
        .from(projects)
        .leftJoin(clients, eq(projects.clientId, clients.id)),
      db
        .select({ category: expenses.category, amount: sql<number>`sum(${expenses.amount})::float8`, n: sql<number>`count(*)::int` })
        .from(expenses)
        .where(and(eq(expenses.status, "approved"), gte(expenses.spentOn, addDays(today, -EXPENSE_DAYS)), lte(expenses.spentOn, today)))
        .groupBy(expenses.category)
        .orderBy(desc(sql`sum(${expenses.amount})`)),
    ]);

  const receivables = open.map((o) => ({ clientId: o.clientId, clientName: o.clientName, balance: balanceDue(o), dueDate: o.dueDate }));
  const aging = ageReceivables(receivables, today);
  const overdue = aging.totals.total - aging.totals.current;

  const invoicedBy = new Map(invoicedRows.map((r) => [r.month, r]));
  const collectedBy = new Map(collectedRows.map((r) => [r.month, r.amount]));
  const months = first.map((key) => ({
    key,
    invoices: invoicedBy.get(key)?.n ?? 0,
    net: invoicedBy.get(key)?.net ?? 0,
    tax: invoicedBy.get(key)?.tax ?? 0,
    collected: collectedBy.get(key) ?? 0,
  }));

  const revenue = new Map(revenueByProject.map((r) => [r.projectId, r]));
  const time = new Map(timeByProject.map((r) => [r.projectId, r]));
  const waiting = new Map(unbilledByProject.map((r) => [r.projectId, r.minutes]));
  const spent = new Map(expenseByProject.map((r) => [r.projectId, r.amount]));
  const projectProfit = projectRows
    .map((p) => {
      const net = revenue.get(p.id)?.net ?? 0;
      const timeCost = Math.round(time.get(p.id)?.cost ?? 0);
      const expenseCost = spent.get(p.id) ?? 0;
      const unbilledMinutes = waiting.get(p.id) ?? 0;
      return {
        id: p.id,
        name: p.name,
        clientName: p.clientName,
        contractValue: p.contractValue,
        invoiced: net,
        minutes: time.get(p.id)?.minutes ?? 0,
        unratedMinutes: time.get(p.id)?.unrated ?? 0,
        timeCost,
        expenseCost,
        profit: net - timeCost - expenseCost,
        margin: marginPercent(net, timeCost + expenseCost),
        unbilledValue: lineAmount(minutesToQuantity(unbilledMinutes), p.hourlyRate ?? defaultHourlyRate),
        archived: p.archivedAt !== null,
      };
    })
    // Leave out projects with no money or time on them at all.
    .filter((p) => p.invoiced !== 0 || p.minutes > 0 || p.expenseCost > 0)
    .sort((a, b) => b.invoiced - a.invoiced || a.name.localeCompare(b.name));

  return {
    outstanding: aging.totals.total,
    overdue,
    thisMonth: months[months.length - 1],
    aging,
    months,
    projectProfit,
    unratedMinutes: projectProfit.reduce((sum, p) => sum + p.unratedMinutes, 0),
    expenseDays: EXPENSE_DAYS,
    expenseCategories: categoryRows,
  };
}

/** Invoices, payments and expenses as flat rows for the accountant's spreadsheet. */
export async function exportFinance(user: SessionUser, kind: "invoices" | "payments" | "expenses") {
  assertCan(user, kind === "expenses" ? "expenses" : "invoices", "export");
  if (kind === "invoices") {
    const rows = await db
      .select({ ...invoiceColumns, clientTaxId: clients.taxId, taxBp: invoices.taxBp })
      .from(invoices)
      .innerJoin(clients, eq(invoices.clientId, clients.id))
      .leftJoin(projects, eq(invoices.projectId, projects.id))
      .where(ne(invoices.status, "draft"))
      .orderBy(asc(invoices.number));
    return { kind, rows } as const;
  }
  if (kind === "payments") {
    const rows = await db
      .select({ paidOn: payments.paidOn, amount: payments.amount, method: payments.method, reference: payments.reference, invoiceNumber: invoices.number, clientName: clients.name })
      .from(payments)
      .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
      .innerJoin(clients, eq(invoices.clientId, clients.id))
      .orderBy(asc(payments.paidOn), asc(payments.createdAt));
    return { kind, rows } as const;
  }
  return { kind, rows: await listExpenses(user, "all") } as const;
}

/** Task-level breakdown of a project's unbilled time, used to build invoice lines. */
export async function unbilledTimeByTask(projectId: string, through: string | null, runner: Pick<typeof db, "select"> = db) {
  return runner
    .select({
      taskId: timeEntries.taskId,
      number: tasks.number,
      title: tasks.title,
      minutes: sql<number>`sum(${timeEntries.minutes})::int`,
    })
    .from(timeEntries)
    .leftJoin(tasks, eq(timeEntries.taskId, tasks.id))
    .where(and(unbilled, eq(timeEntries.projectId, projectId), through ? lte(timeEntries.workDate, through) : undefined))
    .groupBy(timeEntries.taskId, tasks.number, tasks.title)
    .orderBy(asc(tasks.number));
}

export { unbilled as unbilledTimeFilter };
