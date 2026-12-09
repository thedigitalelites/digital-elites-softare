import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NewInvoiceForm, TimeInvoiceForm } from "@/components/finance-forms";
import { InvoiceStatePill } from "@/components/finance-ui";
import { Stat, StatRow, Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { balanceDue, documentNumber, invoiceState } from "@/lib/finance";
import {
  getInvoiceSummary,
  listBillableCompanies,
  listInvoices,
  listProjectOptions,
  listUnbilledProjects,
  type InvoiceFilter,
} from "@/lib/finance-data";
import { formatDate, formatMinutes } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Invoices" };

const FILTERS: InvoiceFilter[] = ["all", "draft", "unpaid", "overdue", "paid", "void"];
const FILTER_LABEL: Record<InvoiceFilter, string> = { all: "All", draft: "Drafts", unpaid: "Unpaid", overdue: "Overdue", paid: "Paid", void: "Void" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("invoices");
  const param = one((await searchParams).show) as InvoiceFilter | undefined;
  const filter: InvoiceFilter = param && FILTERS.includes(param) ? param : "all";
  const { today } = await getToday();
  const [invoices, summary, companies, projects, unbilled, ws] = await Promise.all([
    listInvoices(user, { filter, today }),
    getInvoiceSummary(user, today),
    listBillableCompanies(user),
    listProjectOptions(user),
    listUnbilledProjects(user),
    getWorkspace(),
  ]);
  const currency = ws?.currency ?? "USD";
  const prefix = ws?.invoicePrefix ?? "INV-";
  const unbilledMinutes = unbilled.reduce((sum, p) => sum + p.minutes, 0);
  const counts: Partial<Record<InvoiceFilter, number>> = { draft: summary.drafts, unpaid: summary.unpaid, overdue: summary.overdue };

  return (
    <>
      <PageHeader title="Invoices" description="Draft, issue and track what clients owe. An invoice gets its number when it is issued.">
        {can(user, "invoices", "export") ? (
          <>
            <a href="/finance/export/invoices" className="btn btn-ghost" download>
              <Download size={15} aria-hidden />
              Invoices CSV
            </a>
            <a href="/finance/export/payments" className="btn btn-ghost" download>
              <Download size={15} aria-hidden />
              Payments CSV
            </a>
          </>
        ) : null}
      </PageHeader>

      <StatRow>
        <Stat value={formatMoney(summary.outstanding, currency)} label={`owed on ${summary.unpaid} unpaid ${summary.unpaid === 1 ? "invoice" : "invoices"}`} />
        <Stat value={formatMoney(summary.overdueAmount, currency)} label="of that is overdue" tone={summary.overdueAmount > 0 ? "danger" : undefined} />
        <Stat value={formatMoney(summary.draftAmount, currency)} label={`in ${summary.drafts} ${summary.drafts === 1 ? "draft" : "drafts"}`} />
        <Stat value={formatMinutes(unbilledMinutes)} label="of tracked time not billed yet" />
      </StatRow>

      {can(user, "invoices", "create") ? (
        <div className="mb-5 grid items-start gap-3 lg:grid-cols-2">
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New invoice</summary>
            <div className="border-t border-line px-4 py-4">
              <NewInvoiceForm companies={companies} projects={projects} />
            </div>
          </details>
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Invoice tracked time</summary>
            <div className="border-t border-line px-4 py-4">
              <TimeInvoiceForm
                projects={unbilled.map((p) => ({ id: p.id, name: p.name, clientName: p.clientName, hours: formatMinutes(p.minutes), rate: p.hourlyRate }))}
                defaultRate={ws?.defaultHourlyRate ?? 0}
                currency={currency}
              />
            </div>
          </details>
        </div>
      ) : null}

      <Tabs
        items={FILTERS.map((f) => ({
          href: f === "all" ? "/finance" : `/finance?show=${f}`,
          label: FILTER_LABEL[f],
          active: filter === f,
          count: counts[f],
        }))}
      />

      {invoices.length === 0 ? (
        <EmptyState title={filter === "all" ? "No invoices yet" : `No ${FILTER_LABEL[filter].toLowerCase()} invoices`}>
          {filter === "all" ? "Start one above, build one from tracked time, or create one from an accepted quote." : undefined}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[52rem]">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Client</th>
                <th>Project</th>
                <th>Issued</th>
                <th>Due</th>
                <th className="text-right">Total</th>
                <th className="text-right">Still owed</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                const state = invoiceState(inv, today);
                return (
                  <tr key={inv.id}>
                    <td>
                      <Link href={`/finance/invoices/${inv.id}`} className="tabular font-bold text-ink hover:underline">
                        {inv.number === null ? "Draft" : documentNumber(prefix, inv.number)}
                      </Link>
                    </td>
                    <td>{inv.clientName}</td>
                    <td>{inv.projectName ?? <span className="text-faint">None</span>}</td>
                    <td className="tabular">{inv.issueDate ? formatDate(inv.issueDate, today) : <span className="text-faint">Not issued</span>}</td>
                    <td className={`tabular ${state === "overdue" ? "font-semibold text-danger" : ""}`}>
                      {inv.dueDate ? formatDate(inv.dueDate, today) : <span className="text-faint">Not set</span>}
                    </td>
                    <td className="tabular text-right font-semibold text-ink">{formatMoney(inv.total, currency)}</td>
                    <td className="tabular text-right">{formatMoney(balanceDue(inv), currency)}</td>
                    <td>
                      <InvoiceStatePill state={state} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
