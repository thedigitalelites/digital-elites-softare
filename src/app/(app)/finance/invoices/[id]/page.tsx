import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteInvoiceAction, deletePaymentAction, issueInvoiceAction, voidInvoiceAction } from "@/actions/finance";
import { InvoiceForm, PaymentForm, PrintButton } from "@/components/finance-forms";
import { DocumentSheet, InvoiceStatePill, sheetFrom, sheetTo } from "@/components/finance-ui";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { requireCan } from "@/lib/auth";
import { balanceDue, documentNumber, invoiceState } from "@/lib/finance";
import { getInvoice, listBillableCompanies, listProjectOptions } from "@/lib/finance-data";
import { formatDate, formatMinutes } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { Editable, ViewOnlyNote } from "@/components/ui";
import { can } from "@/lib/access";
import { Attachments } from "@/components/attachments";

export const metadata: Metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("invoices");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [found, ws, { today }] = await Promise.all([getInvoice(user, id), getWorkspace(), getToday()]);
  if (!found || !ws) notFound();
  const { invoice, lines, payments, quote } = found;
  const draft = invoice.status === "draft";
  const [companies, projects] = draft ? await Promise.all([listBillableCompanies(user), listProjectOptions(user)]) : [[], []];
  const currency = ws.currency;
  const state = invoiceState(invoice, today);
  const owed = balanceDue(invoice);
  const label = invoice.number === null ? "Draft invoice" : documentNumber(ws.invoicePrefix, invoice.number);

  const sheet = (
    <DocumentSheet
      kind="Invoice"
      number={invoice.number === null ? "Not numbered yet" : documentNumber(ws.invoicePrefix, invoice.number)}
      stamp={draft ? "Draft" : invoice.status === "void" ? "Void" : invoice.status === "paid" ? "Paid" : undefined}
      from={sheetFrom(ws)}
      to={sheetTo(invoice)}
      logoUrl={ws.logoUrl}
      meta={[
        { label: "Invoice date", value: invoice.issueDate ? formatDate(invoice.issueDate, today) : "On issue" },
        { label: "Due", value: invoice.dueDate ? formatDate(invoice.dueDate, today) : `${ws.paymentTermsDays} days from issue` },
        ...(invoice.projectName ? [{ label: "Project", value: invoice.projectName }] : []),
      ]}
      lines={lines}
      taxLabel={ws.taxLabel}
      taxBp={invoice.taxBp}
      subtotal={invoice.subtotal}
      taxAmount={invoice.taxAmount}
      total={invoice.total}
      paid={invoice.amountPaid}
      currency={currency}
      notes={invoice.notes}
      footer={ws.invoiceFooter}
    />
  );

  return (
    <div className="max-w-6xl print:max-w-none">
      {can(user, "invoices", "edit") ? null : <ViewOnlyNote what="this invoice" />}
      <Editable when={can(user, "invoices", "edit")}>
      <div className="print:hidden">
        <p className="mb-2">
          <Link href="/finance" className="link">
            Invoices
          </Link>
        </p>
        <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="page-title flex flex-wrap items-center gap-3">
              <span className="tabular">{label}</span>
              <InvoiceStatePill state={state} />
            </h1>
            <p className="mt-1 text-body">
              <Link href={`/clients/${invoice.clientId}`} className="link">
                {invoice.clientName}
              </Link>
              {invoice.projectId && invoice.projectName ? (
                <>
                  {", "}
                  <Link href={`/projects/${invoice.projectId}`} className="link">
                    {invoice.projectName}
                  </Link>
                </>
              ) : null}
              {quote ? (
                <>
                  {". From quote "}
                  <Link href={`/quotes/${quote.id}`} className="link">
                    {documentNumber(ws.quotePrefix, quote.number)}
                  </Link>
                </>
              ) : null}
            </p>
          </div>
          {draft ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <PrintButton />
              {invoice.status === "sent" && invoice.amountPaid === 0 ? (
                <ConfirmButton action={voidInvoiceAction.bind(null, invoice.id)} label="Void invoice" confirmLabel="Confirm void" />
              ) : null}
            </div>
          )}
        </header>
      </div>

      {draft ? (
        <>
          {found.billedEntries > 0 ? (
            <p className="mb-5 rounded-xl bg-canvas p-3 text-body">
              Built from {formatMinutes(found.billedMinutes)} of tracked time. Those entries are held by this draft; deleting it
              makes them billable again.
            </p>
          ) : null}
          <section className="mb-8" aria-labelledby="invoice-edit">
            <h2 id="invoice-edit" className="section-title mb-3">
              Draft
            </h2>
            <InvoiceForm
              invoice={{ id: invoice.id, clientId: invoice.clientId, projectId: invoice.projectId, issueDate: invoice.issueDate, dueDate: invoice.dueDate, notes: invoice.notes, taxBp: invoice.taxBp }}
              lines={lines}
              companies={companies}
              projects={projects}
              currency={currency}
              taxLabel={ws.taxLabel}
            />
          </section>
          <section className="mb-10 rounded-xl border border-line-strong p-4" aria-labelledby="invoice-issue">
            <h2 id="invoice-issue" className="font-bold text-ink">
              Issue this invoice
            </h2>
            <p className="hint mb-3 max-w-[70ch]">
              Issuing uses the draft as last saved, gives it the next number and locks it. After that it can be paid or voided,
              not edited. Email is not set up yet, so send the PDF to the client yourself.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ActionButton action={issueInvoiceAction.bind(null, invoice.id)} className="btn btn-primary">
                Issue invoice for {formatMoney(invoice.total, currency)}
              </ActionButton>
              <ConfirmButton action={deleteInvoiceAction.bind(null, invoice.id)} label="Delete draft" confirmLabel="Confirm delete" />
            </div>
          </section>
          <h2 className="section-title mb-3">Preview of the saved draft</h2>
          {sheet}
        </>
      ) : (
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_22rem] print:block">
          {sheet}
          <aside className="print:hidden" aria-labelledby="invoice-payments">
            <h2 id="invoice-payments" className="section-title mb-3">
              Payments
            </h2>
            {payments.length === 0 ? (
              <p className="mb-4 text-muted">{invoice.status === "void" ? "This invoice was voided before any payment." : "Nothing received yet."}</p>
            ) : (
              <ul className="mb-4 divide-y divide-line border-y border-line">
                {payments.map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div>
                      <p className="tabular font-semibold text-ink">{formatMoney(p.amount, currency)}</p>
                      <p className="text-[0.92rem] text-muted">
                        {formatDate(p.paidOn, today)}
                        {p.method ? `, ${p.method}` : ""}
                        {p.reference ? `, ${p.reference}` : ""}
                      </p>
                    </div>
                    {invoice.status !== "void" ? (
                      <ConfirmButton
                        action={deletePaymentAction.bind(null, p.id)}
                        label="Remove"
                        confirmLabel="Confirm"
                        className="btn btn-ghost btn-sm text-danger"
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {invoice.status === "sent" ? (
              <div className="rounded-xl border border-line-strong p-4">
                <p className="mb-3 font-bold text-ink">{formatMoney(owed, currency)} still owed</p>
                <PaymentForm invoiceId={invoice.id} owed={owed} today={today} currency={currency} />
              </div>
            ) : invoice.status === "paid" ? (
              <p className="rounded-xl bg-brand-soft p-3 font-semibold text-ink">
                Paid in full{invoice.paidAt ? ` on ${formatDate(invoice.paidAt.toISOString().slice(0, 10), today)}` : ""}.
              </p>
            ) : null}
          </aside>
        </div>
      )}
      </Editable>
      <section className="mt-10 max-w-3xl print:hidden" aria-labelledby="invoice-files">
        <h2 id="invoice-files" className="section-title mb-2">
          Files
        </h2>
        <Attachments user={user} entity="invoice" entityId={invoice.id} />
      </section>
    </div>
  );
}
