import type { Metadata } from "next";
import Link from "next/link";
import { NewQuoteForm } from "@/components/finance-forms";
import { QuoteStatusPill } from "@/components/finance-ui";
import { Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import type { QuoteStatus } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import { QUOTE_STATUS_LABEL, documentNumber } from "@/lib/finance";
import { listBillableCompanies, listQuotes } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Quotes" };

const STATUSES: QuoteStatus[] = ["draft", "sent", "accepted", "declined"];

export default async function QuotesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("quotes");
  const param = one((await searchParams).status) as QuoteStatus | undefined;
  const status = param && STATUSES.includes(param) ? param : "all";
  const [quotes, companies, ws, { today }] = await Promise.all([
    listQuotes(user, { status }),
    listBillableCompanies(user),
    getWorkspace(),
    getToday(),
  ]);
  const currency = ws?.currency ?? "USD";
  const prefix = ws?.quotePrefix ?? "Q-";

  return (
    <>
      <PageHeader title="Quotes" description="Priced proposals for clients and prospects. An accepted quote becomes an invoice with the same lines." />

      {can(user, "quotes", "create") ? (
        <details className="mb-5 rounded-xl border border-line-strong" open={quotes.length === 0 && status === "all"}>
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New quote</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <NewQuoteForm companies={companies} />
          </div>
        </details>
      ) : null}

      <Tabs
        items={[
          { href: "/quotes", label: "All", active: status === "all" },
          ...STATUSES.map((s) => ({ href: `/quotes?status=${s}`, label: QUOTE_STATUS_LABEL[s], active: status === s })),
        ]}
      />

      {quotes.length === 0 ? (
        <EmptyState title={status === "all" ? "No quotes yet" : `No ${QUOTE_STATUS_LABEL[status].toLowerCase()} quotes`}>
          {status === "all" ? "Start one above, or from a deal's page to carry over its company and value." : undefined}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[48rem]">
            <thead>
              <tr>
                <th>Quote</th>
                <th>Title</th>
                <th>For</th>
                <th>Date</th>
                <th>Valid until</th>
                <th className="text-right">Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td className="tabular font-semibold text-muted">{documentNumber(prefix, q.number)}</td>
                  <td>
                    <Link href={`/quotes/${q.id}`} className="font-bold text-ink hover:underline">
                      {q.title}
                    </Link>
                  </td>
                  <td>{q.clientName}</td>
                  <td className="tabular">{formatDate(q.issueDate, today)}</td>
                  <td className={`tabular ${q.status === "sent" && q.validUntil && q.validUntil < today ? "font-semibold text-danger" : ""}`}>
                    {q.validUntil ? formatDate(q.validUntil, today) : <span className="text-faint">Not set</span>}
                  </td>
                  <td className="tabular text-right font-semibold text-ink">{formatMoney(q.total, currency)}</td>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <QuoteStatusPill status={q.status} />
                      {q.invoiceId ? <span className="text-muted">Invoiced</span> : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
