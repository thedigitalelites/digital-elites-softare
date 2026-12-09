import type { Metadata } from "next";
import { deleteExpenseAction } from "@/actions/finance";
import { ExpenseDecision, ExpenseForm } from "@/components/finance-forms";
import { ExpenseStatusPill } from "@/components/finance-ui";
import { ConfirmButton } from "@/components/forms";
import { Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { countPendingExpenses, listExpenses, listProjectOptions } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Expenses" };

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const finance = can(user, "expenses");
  const param = one((await searchParams).show);
  // Everyone's expenses are for Finance. Anyone else only ever sees their own.
  const scope = finance && (param === "pending" || param === "all") ? param : "mine";
  const [rows, pending, projects, ws, { today }] = await Promise.all([
    listExpenses(user, scope),
    countPendingExpenses(user),
    listProjectOptions(user),
    getWorkspace(),
    getToday(),
  ]);
  const currency = ws?.currency ?? "USD";
  const total = rows.filter((r) => r.status !== "rejected").reduce((sum, r) => sum + r.amount, 0);

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Money you spent for the business. Submit it here and finance approves or rejects it; approved expenses on a project count towards its costs."
      />

      <details className="mb-5 rounded-xl border border-line-strong" open={rows.length === 0 && scope === "mine"}>
        <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Submit an expense</summary>
        <div className="border-t border-line px-4 py-4">
          <ExpenseForm projects={projects} today={today} currency={currency} />
        </div>
      </details>

      {finance ? (
        <Tabs
          items={[
            { href: "/expenses", label: "Mine", active: scope === "mine" },
            { href: "/expenses?show=pending", label: "To approve", active: scope === "pending", count: pending },
            { href: "/expenses?show=all", label: "Everyone's", active: scope === "all" },
          ]}
        />
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title={scope === "pending" ? "Nothing waiting for approval" : "No expenses yet"}>
          {scope === "mine" ? "Submit your first expense above." : undefined}
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-muted">
            {rows.length} {rows.length === 1 ? "expense" : "expenses"}, {formatMoney(total, currency)} not counting rejected ones.
          </p>
          <div className="overflow-x-auto">
            <table className="table min-w-[56rem]">
              <thead>
                <tr>
                  <th>Date</th>
                  {scope === "mine" ? null : <th>Who</th>}
                  <th>Category</th>
                  <th>Paid to</th>
                  <th>Project</th>
                  <th className="text-right">Amount</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td className="tabular">{formatDate(e.spentOn, today)}</td>
                    {scope === "mine" ? null : <td>{e.userName}</td>}
                    <td>
                      <span className="font-semibold text-ink">{e.category}</span>
                      {e.description ? <span className="block text-muted">{e.description}</span> : null}
                    </td>
                    <td>{e.vendor || <span className="text-faint">Not given</span>}</td>
                    <td>{e.projectName ?? <span className="text-faint">None</span>}</td>
                    <td className="tabular text-right font-semibold text-ink">{formatMoney(e.amount, currency)}</td>
                    <td>
                      <ExpenseStatusPill status={e.status} />
                      {e.decisionNote ? <span className="mt-0.5 block text-muted">{e.decisionNote}</span> : null}
                    </td>
                    <td className="text-right">
                      {scope !== "mine" && e.status === "submitted" && can(user, "expenses", "approve") ? (
                        <ExpenseDecision id={e.id} who={e.userName} />
                      ) : e.status === "submitted" && e.userId === user.id ? (
                        <ConfirmButton
                          action={deleteExpenseAction.bind(null, e.id)}
                          label="Withdraw"
                          confirmLabel="Confirm"
                          className="btn btn-ghost btn-sm text-danger"
                        />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
