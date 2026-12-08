import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteQuoteAction, quoteToInvoiceAction, setQuoteStatusAction } from "@/actions/finance";
import { PrintButton, QuoteForm } from "@/components/finance-forms";
import { DocumentSheet, QuoteStatusPill, sheetFrom, sheetTo } from "@/components/finance-ui";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { documentNumber } from "@/lib/finance";
import { getQuote, listBillableCompanies } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { dealRef } from "@/lib/sales";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { Editable, ViewOnlyNote } from "@/components/ui";

export const metadata: Metadata = { title: "Quote" };

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("quotes");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [found, ws, { today }] = await Promise.all([getQuote(user, id), getWorkspace(), getToday()]);
  if (!found || !ws) notFound();
  const { quote, lines } = found;
  const draft = quote.status === "draft";
  const companies = draft ? await listBillableCompanies(user) : [];
  const number = documentNumber(ws.quotePrefix, quote.number);
  // Turning an accepted quote into an invoice needs permission to create invoices.
  const finance = can(user, "invoices", "create");

  const sheet = (
    <DocumentSheet
      kind="Quote"
      number={number}
      stamp={draft ? "Draft" : quote.status === "declined" ? "Declined" : quote.status === "accepted" ? "Accepted" : undefined}
      from={sheetFrom(ws)}
      to={sheetTo(quote)}
      logoUrl={ws.logoUrl}
      title={quote.title}
      meta={[
        { label: "Date", value: formatDate(quote.issueDate, today) },
        ...(quote.validUntil ? [{ label: "Valid until", value: formatDate(quote.validUntil, today) }] : []),
      ]}
      lines={lines}
      taxLabel={ws.taxLabel}
      taxBp={quote.taxBp}
      subtotal={quote.subtotal}
      taxAmount={quote.taxAmount}
      total={quote.total}
      currency={ws.currency}
      notes={quote.notes}
    />
  );

  return (
    <div className="max-w-5xl print:max-w-none">
      {can(user, "quotes", "edit") ? null : <ViewOnlyNote what="this quote" />}
      <Editable when={can(user, "quotes", "edit")}>
      <div className="print:hidden">
        <p className="mb-2">
          <Link href="/quotes" className="link">
            Quotes
          </Link>
        </p>
        <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="tabular font-semibold text-muted">{number}</p>
            <h1 className="page-title flex flex-wrap items-center gap-3">
              {quote.title}
              <QuoteStatusPill status={quote.status} />
            </h1>
            <p className="mt-1 text-body">
              <Link href={`/clients/${quote.clientId}`} className="link">
                {quote.clientName}
              </Link>
              {quote.dealId && quote.dealNumber !== null && can(user, "deals") ? (
                <>
                  {". For the deal "}
                  <Link href={`/sales/deals/${quote.dealId}`} className="link">
                    {dealRef(quote.dealNumber)} {quote.dealTitle}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
          {draft ? null : <PrintButton />}
        </header>

        <section className="mb-8 rounded-xl border border-line-strong p-4" aria-label="Next step">
          {draft ? (
            <>
              <p className="hint mb-3">Save your changes first. Marking it sent locks the quote until it is reopened as a draft.</p>
              <div className="flex flex-wrap items-center gap-3">
                <ActionButton action={setQuoteStatusAction.bind(null, quote.id, "sent")} className="btn btn-primary">
                  Mark as sent
                </ActionButton>
                <ConfirmButton action={deleteQuoteAction.bind(null, quote.id)} label="Delete draft" confirmLabel="Confirm delete" />
              </div>
            </>
          ) : quote.status === "sent" ? (
            <>
              <p className="mb-3 text-body">Sent. Record the client&apos;s answer when you have it.</p>
              <div className="flex flex-wrap items-center gap-3">
                <ActionButton action={setQuoteStatusAction.bind(null, quote.id, "accepted")} className="btn btn-primary">
                  Client accepted
                </ActionButton>
                <ActionButton action={setQuoteStatusAction.bind(null, quote.id, "declined")}>Client declined</ActionButton>
                <ActionButton action={setQuoteStatusAction.bind(null, quote.id, "draft")} className="btn btn-ghost">
                  Reopen as draft
                </ActionButton>
              </div>
            </>
          ) : quote.invoiceId ? (
            <p className="text-body">
              Accepted and invoiced
              {finance ? (
                <>
                  {" as "}
                  <Link href={`/finance/invoices/${quote.invoiceId}`} className="link">
                    {quote.invoiceNumber === null ? "a draft invoice" : documentNumber(ws.invoicePrefix, quote.invoiceNumber)}
                  </Link>
                </>
              ) : null}
              .
            </p>
          ) : (
            <>
              <p className="mb-3 text-body">
                {quote.status === "accepted"
                  ? finance
                    ? "Accepted. Create the invoice when you are ready to bill."
                    : "Accepted. Someone whose role covers invoices can now create the invoice."
                  : "Declined."}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {quote.status === "accepted" && finance ? (
                  <ActionButton action={quoteToInvoiceAction.bind(null, quote.id)} className="btn btn-primary">
                    Create invoice
                  </ActionButton>
                ) : null}
                <ActionButton action={setQuoteStatusAction.bind(null, quote.id, "draft")} className="btn btn-ghost">
                  Reopen as draft
                </ActionButton>
              </div>
            </>
          )}
        </section>

        {draft ? (
          <section className="mb-10" aria-labelledby="quote-edit">
            <h2 id="quote-edit" className="section-title mb-3">
              Draft
            </h2>
            <QuoteForm
              quote={{ id: quote.id, title: quote.title, clientId: quote.clientId, issueDate: quote.issueDate, validUntil: quote.validUntil, notes: quote.notes, taxBp: quote.taxBp }}
              lines={lines}
              companies={companies}
              currency={ws.currency}
              taxLabel={ws.taxLabel}
            />
            <h2 className="section-title mb-3 mt-10">Preview of the saved draft</h2>
          </section>
        ) : null}
      </div>
      {sheet}
      </Editable>
    </div>
  );
}
