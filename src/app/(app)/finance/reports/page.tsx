import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Stat, StatRow } from "@/components/sales-ui";
import { PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { AGING_BUCKETS, AGING_LABEL } from "@/lib/finance";
import { getFinanceReport } from "@/lib/finance-data";
import { formatMinutes } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Finance reports" };

const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = (key: string) => monthName.format(new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1)));

function Report({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mb-10" aria-labelledby={id}>
      <h2 id={id} className="section-title">
        {title}
      </h2>
      {note ? <p className="hint mb-2 max-w-[80ch]">{note}</p> : <div className="mb-2" />}
      {children}
    </section>
  );
}

export default async function FinanceReportsPage() {
  const user = await requireCan("finance_reports");
  const [{ today }, ws] = await Promise.all([getToday(), getWorkspace()]);
  const report = await getFinanceReport(user, today, ws?.defaultHourlyRate ?? 0);
  const currency = ws?.currency ?? "USD";
  const taxLabel = ws?.taxLabel ?? "Tax";
  const money = (minor: number) => formatMoney(minor, currency);
  const { aging } = report;

  return (
    <div className="max-w-6xl">
      <PageHeader title="Finance reports" description="What is owed, what came in, and which projects make money.">
        <a href="/finance/export/invoices" className="btn btn-ghost" download>
          <Download size={15} aria-hidden />
          Invoices CSV
        </a>
        <a href="/finance/export/payments" className="btn btn-ghost" download>
          <Download size={15} aria-hidden />
          Payments CSV
        </a>
        <a href="/finance/export/expenses" className="btn btn-ghost" download>
          <Download size={15} aria-hidden />
          Expenses CSV
        </a>
      </PageHeader>

      <StatRow>
        <Stat value={money(report.outstanding)} label="owed by clients" />
        <Stat value={money(report.overdue)} label="of that is overdue" tone={report.overdue > 0 ? "danger" : undefined} />
        <Stat value={money(report.thisMonth.net)} label={`invoiced in ${monthLabel(report.thisMonth.key)}, before tax`} />
        <Stat value={money(report.thisMonth.collected)} label="received this month" />
      </StatRow>

      <Report id="report-aging" title="Who owes what" note="Unpaid invoice balances by client, grouped by how far past the due date they are.">
        {aging.rows.length === 0 ? (
          <p className="text-muted">Nothing is owed.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[52rem]">
              <thead>
                <tr>
                  <th>Client</th>
                  {AGING_BUCKETS.map((b) => (
                    <th key={b} className="text-right">
                      {AGING_LABEL[b]}
                    </th>
                  ))}
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {aging.rows.map((row) => (
                  <tr key={row.clientId}>
                    <td>
                      <Link href={`/clients/${row.clientId}`} className="font-semibold text-ink hover:underline">
                        {row.clientName}
                      </Link>
                    </td>
                    {AGING_BUCKETS.map((b) => (
                      <td key={b} className={`tabular text-right ${b !== "current" && row[b] > 0 ? "font-semibold text-danger" : ""}`}>
                        {row[b] > 0 ? money(row[b]) : <span className="text-faint">0</span>}
                      </td>
                    ))}
                    <td className="tabular text-right font-bold text-ink">{money(row.total)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="font-bold text-ink">Total</td>
                  {AGING_BUCKETS.map((b) => (
                    <td key={b} className="tabular text-right font-bold text-ink">
                      {money(aging.totals[b])}
                    </td>
                  ))}
                  <td className="tabular text-right font-bold text-ink">{money(aging.totals.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Report>

      <Report
        id="report-months"
        title="Invoiced and received by month"
        note="Invoiced counts issued invoices by their invoice date, before tax. Received counts payments by the date they came in, tax included."
      >
        <div className="overflow-x-auto">
          <table className="table min-w-[40rem]">
            <thead>
              <tr>
                <th>Month</th>
                <th className="text-right">Invoices</th>
                <th className="text-right">Invoiced</th>
                <th className="text-right">{taxLabel} charged</th>
                <th className="text-right">Received</th>
              </tr>
            </thead>
            <tbody>
              {report.months.map((m) => (
                <tr key={m.key}>
                  <td className="font-semibold text-ink">{monthLabel(m.key)}</td>
                  <td className="tabular text-right">{m.invoices}</td>
                  <td className="tabular text-right">{money(m.net)}</td>
                  <td className="tabular text-right">{money(m.tax)}</td>
                  <td className="tabular text-right font-semibold text-ink">{money(m.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Report>

      <Report
        id="report-projects"
        title="Profit by project"
        note="Income is what has been invoiced before tax. Cost is tracked hours at each person's hourly cost, plus approved expenses. Set hourly costs on the Team page."
      >
        {report.projectProfit.length === 0 ? (
          <p className="text-muted">No projects have income, time or expenses yet.</p>
        ) : (
          <>
            {report.unratedMinutes > 0 ? (
              <p className="mb-3 rounded-xl bg-warn-soft p-3 text-warn">
                {formatMinutes(report.unratedMinutes)} of tracked time belongs to people with no hourly cost set, so it counts as
                free here and profit is overstated.
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="table min-w-[60rem]">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th className="text-right">Invoiced</th>
                    <th className="text-right">Time</th>
                    <th className="text-right">Time cost</th>
                    <th className="text-right">Expenses</th>
                    <th className="text-right">Profit</th>
                    <th className="text-right">Margin</th>
                    <th className="text-right">Not billed yet</th>
                  </tr>
                </thead>
                <tbody>
                  {report.projectProfit.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/projects/${p.id}`} className="font-semibold text-ink hover:underline">
                          {p.name}
                        </Link>
                        {p.clientName ? <span className="block text-muted">{p.clientName}</span> : null}
                      </td>
                      <td className="tabular text-right">{money(p.invoiced)}</td>
                      <td className="tabular text-right">{formatMinutes(p.minutes)}</td>
                      <td className="tabular text-right">{money(p.timeCost)}</td>
                      <td className="tabular text-right">{money(p.expenseCost)}</td>
                      <td className={`tabular text-right font-bold ${p.profit < 0 ? "text-danger" : "text-ink"}`}>{money(p.profit)}</td>
                      <td className="tabular text-right">{p.margin === null ? <span className="text-faint">No income</span> : `${p.margin}%`}</td>
                      <td className="tabular text-right">{p.unbilledValue > 0 ? money(p.unbilledValue) : <span className="text-faint">0</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Report>

      <Report id="report-expenses" title="Expenses by category" note={`Approved expenses from the last ${report.expenseDays} days.`}>
        {report.expenseCategories.length === 0 ? (
          <p className="text-muted">No approved expenses in this period.</p>
        ) : (
          <table className="table max-w-xl">
            <thead>
              <tr>
                <th>Category</th>
                <th className="text-right">Expenses</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {report.expenseCategories.map((c) => (
                <tr key={c.category}>
                  <td className="font-semibold text-ink">{c.category}</td>
                  <td className="tabular text-right">{c.n}</td>
                  <td className="tabular text-right">{money(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Report>
    </div>
  );
}
