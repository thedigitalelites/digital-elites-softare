import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { InvoiceStatePill } from "@/components/finance-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireClientUser } from "@/lib/auth";
import { balanceDue, documentNumber, invoiceState } from "@/lib/finance";
import { listPortalInvoices } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { getToday, getWorkspace } from "@/lib/workspace";
import { clientCan } from "@/lib/access";

export const metadata: Metadata = { title: "Invoices" };

export default async function PortalInvoicesPage() {
  const user = await requireClientUser();
  if (!clientCan(user, "invoices")) notFound();
  const [invoices, ws, { today }] = await Promise.all([listPortalInvoices(user), getWorkspace(), getToday()]);
  const currency = ws?.currency ?? "USD";
  const prefix = ws?.invoicePrefix ?? "INV-";
  const owed = invoices.reduce((sum, inv) => sum + balanceDue(inv), 0);

  return (
    <>
      <PageHeader
        title="Invoices"
        description={invoices.length === 0 ? undefined : owed > 0 ? `${formatMoney(owed, currency)} is waiting to be paid.` : "Everything is paid. Thank you."}
      />
      {invoices.length === 0 ? (
        <EmptyState title="No invoices yet">Invoices appear here once they have been issued to you.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[36rem]">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Date</th>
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
                      <Link href={`/portal/invoices/${inv.id}`} className="tabular font-bold text-ink hover:underline">
                        {documentNumber(prefix, inv.number ?? 0)}
                      </Link>
                      {inv.projectName ? <span className="block text-muted">{inv.projectName}</span> : null}
                    </td>
                    <td className="tabular">{inv.issueDate ? formatDate(inv.issueDate, today) : ""}</td>
                    <td className={`tabular ${state === "overdue" ? "font-semibold text-danger" : ""}`}>{inv.dueDate ? formatDate(inv.dueDate, today) : ""}</td>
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
