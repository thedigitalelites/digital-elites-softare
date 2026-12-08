import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/finance-forms";
import { DocumentSheet, InvoiceStatePill, sheetFrom, sheetTo } from "@/components/finance-ui";
import { requireClientUser } from "@/lib/auth";
import { documentNumber, invoiceState } from "@/lib/finance";
import { getPortalInvoice } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { clientCan } from "@/lib/access";

export const metadata: Metadata = { title: "Invoice" };

export default async function PortalInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireClientUser();
  if (!clientCan(user, "invoices")) notFound();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [found, ws, { today }] = await Promise.all([getPortalInvoice(user, id), getWorkspace(), getToday()]);
  if (!found || !ws) notFound();
  const { invoice, lines } = found;
  const number = documentNumber(ws.invoicePrefix, invoice.number ?? 0);

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <p className="mb-1">
            <Link href="/portal/invoices" className="link">
              All invoices
            </Link>
          </p>
          <h1 className="page-title flex flex-wrap items-center gap-3">
            <span className="tabular">{number}</span>
            <InvoiceStatePill state={invoiceState(invoice, today)} />
          </h1>
        </div>
        <PrintButton />
      </div>
      <DocumentSheet
        kind="Invoice"
        number={number}
        stamp={invoice.status === "paid" ? "Paid" : undefined}
        from={sheetFrom(ws)}
        to={sheetTo(invoice)}
        logoUrl={ws.logoUrl}
        meta={[
          { label: "Invoice date", value: invoice.issueDate ? formatDate(invoice.issueDate, today) : "" },
          { label: "Due", value: invoice.dueDate ? formatDate(invoice.dueDate, today) : "" },
        ]}
        lines={lines}
        taxLabel={ws.taxLabel}
        taxBp={invoice.taxBp}
        subtotal={invoice.subtotal}
        taxAmount={invoice.taxAmount}
        total={invoice.total}
        paid={invoice.amountPaid}
        currency={ws.currency}
        notes={invoice.notes}
        footer={ws.invoiceFooter}
      />
    </>
  );
}
