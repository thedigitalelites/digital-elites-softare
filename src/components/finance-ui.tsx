import type { ReactNode } from "react";
import type { ExpenseStatus, QuoteStatus } from "@/db/schema";
import {
  EXPENSE_STATUS_LABEL,
  INVOICE_STATE_LABEL,
  QUOTE_STATUS_LABEL,
  quantityText,
  taxRateText,
  type InvoiceState,
} from "@/lib/finance";
import { formatMoney } from "@/lib/money";

const INVOICE_STATE_STYLE: Record<InvoiceState, string> = {
  draft: "bg-canvas text-body",
  sent: "bg-info-soft text-info",
  part_paid: "bg-warn-soft text-warn",
  overdue: "bg-danger-soft text-danger",
  paid: "bg-brand-soft text-ink",
  void: "bg-canvas text-muted line-through",
};

export function InvoiceStatePill({ state }: { state: InvoiceState }) {
  return <span className={`chip ${INVOICE_STATE_STYLE[state]}`}>{INVOICE_STATE_LABEL[state]}</span>;
}

const QUOTE_STATUS_STYLE: Record<QuoteStatus, string> = {
  draft: "bg-canvas text-body",
  sent: "bg-info-soft text-info",
  accepted: "bg-brand-soft text-ink",
  declined: "bg-canvas text-muted",
};

export function QuoteStatusPill({ status }: { status: QuoteStatus }) {
  return <span className={`chip ${QUOTE_STATUS_STYLE[status]}`}>{QUOTE_STATUS_LABEL[status]}</span>;
}

const EXPENSE_STATUS_STYLE: Record<ExpenseStatus, string> = {
  submitted: "bg-warn-soft text-warn",
  approved: "bg-brand-soft text-ink",
  rejected: "bg-danger-soft text-danger",
};

export function ExpenseStatusPill({ status }: { status: ExpenseStatus }) {
  return <span className={`chip ${EXPENSE_STATUS_STYLE[status]}`}>{EXPENSE_STATUS_LABEL[status]}</span>;
}

export type SheetParty = { name: string; lines: string[] };

/**
 * A quote or invoice as the client receives it. On screen it is a bordered
 * sheet; when printed, everything else on the page is hidden and the sheet
 * fills the paper, so "Print or save as PDF" gives a clean document.
 */
export function DocumentSheet({
  kind,
  number,
  stamp,
  from,
  to,
  logoUrl,
  meta,
  lines,
  taxLabel,
  taxBp,
  subtotal,
  taxAmount,
  total,
  paid,
  currency,
  notes,
  footer,
  title,
}: {
  kind: "Invoice" | "Quote";
  number: string;
  /** A word across the corner for anything that is not a live document: Draft, Void, Paid. */
  stamp?: string;
  from: SheetParty;
  to: SheetParty;
  logoUrl?: string | null;
  meta: { label: string; value: ReactNode }[];
  lines: { id: string; description: string; quantity: number; unitPrice: number; amount: number }[];
  taxLabel: string;
  taxBp: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  /** Set on invoices to show what has been paid and what is still owed. */
  paid?: number;
  currency: string;
  notes?: string;
  footer?: string;
  title?: string;
}) {
  const money = (minor: number) => formatMoney(minor, currency);
  return (
    <article className="doc-sheet mx-auto w-full max-w-[52rem] rounded-xl border border-line-strong bg-surface p-8 sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={from.name} className="mb-3 h-10 w-auto max-w-[12rem] object-contain object-left" />
          ) : null}
          <p className="text-[1.05rem] font-extrabold text-ink">{from.name}</p>
          {from.lines.map((line, i) => (
            <p key={i} className="whitespace-pre-line text-body">
              {line}
            </p>
          ))}
        </div>
        <div className="text-right">
          <p className="text-[1.7rem] font-extrabold leading-tight text-ink">{kind}</p>
          <p className="tabular text-[1.05rem] font-semibold text-body">{number}</p>
          {stamp ? <p className="mt-1 inline-block rounded-md border-2 border-current px-2 py-0.5 font-extrabold uppercase text-muted">{stamp}</p> : null}
        </div>
      </header>

      <div className="mt-8 flex flex-wrap justify-between gap-6">
        <div>
          <p className="text-[0.9rem] font-semibold text-muted">{kind === "Invoice" ? "Bill to" : "Prepared for"}</p>
          <p className="font-bold text-ink">{to.name}</p>
          {to.lines.map((line, i) => (
            <p key={i} className="whitespace-pre-line text-body">
              {line}
            </p>
          ))}
        </div>
        <dl className="grid grid-cols-[auto_auto] content-start gap-x-6 gap-y-1 text-right">
          {meta.map((m) => (
            <div key={m.label} className="contents">
              <dt className="text-muted">{m.label}</dt>
              <dd className="tabular font-semibold text-ink">{m.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {title ? <p className="mt-8 text-[1.1rem] font-bold text-ink">{title}</p> : null}

      <table className="mt-6 w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-ink text-left">
            <th className="py-2 font-bold text-ink">Description</th>
            <th className="w-20 py-2 text-right font-bold text-ink">Qty</th>
            <th className="w-28 py-2 text-right font-bold text-ink">Price</th>
            <th className="w-32 py-2 text-right font-bold text-ink">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={4} className="py-4 text-muted">
                No lines yet.
              </td>
            </tr>
          ) : (
            lines.map((l) => (
              <tr key={l.id} className="border-b border-line align-top">
                <td className="py-2.5 pr-3 text-ink">{l.description}</td>
                <td className="tabular py-2.5 text-right text-body">{quantityText(l.quantity)}</td>
                <td className="tabular py-2.5 text-right text-body">{money(l.unitPrice)}</td>
                <td className="tabular py-2.5 text-right font-semibold text-ink">{money(l.amount)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <dl className="ml-auto mt-4 w-full max-w-xs space-y-1.5">
        <div className="flex justify-between">
          <dt className="text-muted">Subtotal</dt>
          <dd className="tabular text-ink">{money(subtotal)}</dd>
        </div>
        {taxBp > 0 ? (
          <div className="flex justify-between">
            <dt className="text-muted">
              {taxLabel} {taxRateText(taxBp)}%
            </dt>
            <dd className="tabular text-ink">{money(taxAmount)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between border-t-2 border-ink pt-2 text-[1.15rem] font-extrabold text-ink">
          <dt>Total</dt>
          <dd className="tabular">{money(total)}</dd>
        </div>
        {paid !== undefined && paid > 0 ? (
          <>
            <div className="flex justify-between">
              <dt className="text-muted">Paid</dt>
              <dd className="tabular text-ink">{money(paid)}</dd>
            </div>
            <div className="flex justify-between font-bold text-ink">
              <dt>Balance due</dt>
              <dd className="tabular">{money(Math.max(total - paid, 0))}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {notes ? <p className="mt-8 whitespace-pre-line text-body">{notes}</p> : null}
      {footer ? <p className="mt-6 whitespace-pre-line border-t border-line pt-4 text-[0.95rem] text-muted">{footer}</p> : null}
    </article>
  );
}

/** The business's own details as they appear at the top of a document. */
export function sheetFrom(ws: { name: string; legalName: string; address: string; taxId: string }): SheetParty {
  return { name: ws.legalName || ws.name, lines: [ws.address, ws.taxId ? `Tax number: ${ws.taxId}` : ""].filter(Boolean) };
}

/** The client's details as they appear under "Bill to". */
export function sheetTo(client: {
  clientName: string;
  clientContact: string | null;
  clientBillingAddress: string;
  clientBillingEmail: string;
  clientTaxId: string;
}): SheetParty {
  return {
    name: client.clientName,
    lines: [
      client.clientContact ?? "",
      client.clientBillingAddress,
      client.clientBillingEmail,
      client.clientTaxId ? `Tax number: ${client.clientTaxId}` : "",
    ].filter(Boolean),
  };
}
