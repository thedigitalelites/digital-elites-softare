"use client";

import { Plus, Printer, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { setCostRateAction, setFinanceAccessAction } from "@/actions/admin";
import {
  createInvoiceAction,
  createInvoiceFromTimeAction,
  createQuoteAction,
  decideExpenseAction,
  recordPaymentAction,
  saveInvoiceAction,
  saveQuoteAction,
  submitExpenseAction,
  updateBillingDetailsAction,
  updateFinanceSettingsAction,
} from "@/actions/finance";
import {
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  computeTotals,
  parseQuantity,
  parseTaxRate,
  quantityText,
  taxRateText,
} from "@/lib/finance";
import { formatMoney, moneyInputValue, parseSignedMoney } from "@/lib/money";
import { ActionForm } from "./forms";
import { Field, Switch } from "./sales-forms";

type Option = { id: string; name: string };
type Company = Option & { lifecycle: "prospect" | "client" };
export type LineInput = { description: string; quantity: number; unitPrice: number };

function CompanySelect({ id, companies, defaultId }: { id: string; companies: Company[]; defaultId?: string | null }) {
  return (
    <select id={id} name="clientId" className="select" defaultValue={defaultId ?? ""} required>
      <option value="" disabled>
        Choose a company
      </option>
      {companies.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
          {c.lifecycle === "prospect" ? " (prospect)" : ""}
        </option>
      ))}
    </select>
  );
}

// Line editor ---------------------------------------------------------------------

type Row = { key: number; description: string; quantity: string; unitPrice: string };

/**
 * The lines of a quote or invoice, with the tax rate and running totals. The
 * totals shown here are a preview; the server works them out again when the
 * document is saved.
 */
function LineEditor({ lines, taxBp, taxLabel, currency }: { lines: LineInput[]; taxBp: number; taxLabel: string; currency: string }) {
  const nextKey = useRef(lines.length + 1);
  const blank = (): Row => ({ key: nextKey.current++, description: "", quantity: "1", unitPrice: "" });
  const [rows, setRows] = useState<Row[]>(() =>
    lines.length > 0
      ? lines.map((l, i) => ({ key: i, description: l.description, quantity: quantityText(l.quantity), unitPrice: moneyInputValue(l.unitPrice) }))
      : [{ key: 0, description: "", quantity: "1", unitPrice: "" }],
  );
  const [rate, setRate] = useState(taxRateText(taxBp));
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const priced = rows.map((r) => ({ quantity: parseQuantity(r.quantity) ?? 0, unitPrice: parseSignedMoney(r.unitPrice || "0") ?? 0 }));
  const totals = computeTotals(priced, parseTaxRate(rate) ?? 0);

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse">
          <thead>
            <tr className="text-left text-[0.9rem] text-muted">
              <th className="pb-1 font-semibold">Description</th>
              <th className="w-24 pb-1 pl-2 font-semibold">Quantity</th>
              <th className="w-32 pb-1 pl-2 font-semibold">Price</th>
              <th className="w-32 pb-1 pl-2 text-right font-semibold">Amount</th>
              <th className="w-9 pb-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.key} className="align-top">
                <td className="py-1">
                  <input
                    name="description"
                    aria-label={`Line ${i + 1} description`}
                    className="input"
                    maxLength={300}
                    value={row.description}
                    onChange={(e) => update(row.key, { description: e.target.value })}
                    placeholder={i === 0 ? "Website design and build" : ""}
                  />
                </td>
                <td className="py-1 pl-2">
                  <input
                    name="quantity"
                    aria-label={`Line ${i + 1} quantity`}
                    className="input tabular"
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(e) => update(row.key, { quantity: e.target.value })}
                  />
                </td>
                <td className="py-1 pl-2">
                  <input
                    name="unitPrice"
                    aria-label={`Line ${i + 1} price`}
                    className="input tabular"
                    inputMode="decimal"
                    value={row.unitPrice}
                    onChange={(e) => update(row.key, { unitPrice: e.target.value })}
                    placeholder="0"
                  />
                </td>
                <td className="tabular py-1 pl-2 pt-3 text-right font-semibold text-ink">{formatMoney(totals.amounts[i] ?? 0, currency)}</td>
                <td className="py-1 pl-1 pt-2">
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-faint hover:bg-canvas hover:text-danger"
                    >
                      <X size={15} aria-hidden />
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((rs) => [...rs, blank()])}>
            <Plus size={14} aria-hidden />
            Add line
          </button>
          <p className="hint mt-1">For a discount, add a line with a negative price.</p>
        </div>
        <dl className="w-72 space-y-1.5">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd className="tabular">{formatMoney(totals.subtotal, currency)}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-2 text-muted">
              <label htmlFor="doc-tax-rate">{taxLabel}</label>
              <input
                id="doc-tax-rate"
                name="taxRate"
                className="input tabular h-8 w-16 px-2"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                aria-describedby="doc-tax-unit"
              />
              <span id="doc-tax-unit">%</span>
            </dt>
            <dd className="tabular">{formatMoney(totals.taxAmount, currency)}</dd>
          </div>
          <div className="flex justify-between border-t border-line-strong pt-1.5 text-[1.05rem] font-bold text-ink">
            <dt>Total</dt>
            <dd className="tabular">{formatMoney(totals.total, currency)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

// Invoices ------------------------------------------------------------------------

export function InvoiceForm({
  invoice,
  lines,
  companies,
  projects,
  currency,
  taxLabel,
}: {
  invoice: { id: string; clientId: string; projectId: string | null; issueDate: string | null; dueDate: string | null; notes: string; taxBp: number };
  lines: LineInput[];
  companies: Company[];
  projects: Option[];
  currency: string;
  taxLabel: string;
}) {
  const id = useId();
  return (
    <ActionForm action={saveInvoiceAction} submitLabel="Save draft" className="space-y-5">
      <input type="hidden" name="id" value={invoice.id} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Bill to" htmlFor={`${id}-client`}>
          <CompanySelect id={`${id}-client`} companies={companies} defaultId={invoice.clientId} />
        </Field>
        <Field label="Project" htmlFor={`${id}-project`}>
          <select id={`${id}-project`} name="projectId" className="select" defaultValue={invoice.projectId ?? ""}>
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Invoice date" htmlFor={`${id}-issue`} hint="Empty uses the day it is issued.">
          <input id={`${id}-issue`} name="issueDate" type="date" className="input" defaultValue={invoice.issueDate ?? ""} />
        </Field>
        <Field label="Due date" htmlFor={`${id}-due`} hint="Empty uses your payment terms.">
          <input id={`${id}-due`} name="dueDate" type="date" className="input" defaultValue={invoice.dueDate ?? ""} />
        </Field>
      </div>
      <LineEditor lines={lines} taxBp={invoice.taxBp} taxLabel={taxLabel} currency={currency} />
      <Field label="Note to the client" htmlFor={`${id}-notes`} hint="Printed on the invoice, above your payment details.">
        <textarea id={`${id}-notes`} name="notes" className="textarea" rows={2} maxLength={2000} defaultValue={invoice.notes} />
      </Field>
    </ActionForm>
  );
}

export function NewInvoiceForm({ companies, projects, defaultClientId }: { companies: Company[]; projects: Option[]; defaultClientId?: string }) {
  const id = useId();
  return (
    <ActionForm action={createInvoiceAction} submitLabel="Start invoice" pendingLabel="Starting…" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Bill to" htmlFor={`${id}-client`}>
          <CompanySelect id={`${id}-client`} companies={companies} defaultId={defaultClientId} />
        </Field>
        <Field label="Project" htmlFor={`${id}-project`} hint="Optional. Links the income to the project's profit.">
          <select id={`${id}-project`} name="projectId" className="select" defaultValue="">
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </ActionForm>
  );
}

export function TimeInvoiceForm({
  projects,
  defaultRate,
  currency,
}: {
  projects: { id: string; name: string; clientName: string | null; hours: string; rate: number | null }[];
  defaultRate: number;
  currency: string;
}) {
  const id = useId();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const chosen = projects.find((p) => p.id === projectId);
  if (projects.length === 0) return <p className="text-muted">No billable time is waiting to be invoiced.</p>;
  return (
    <ActionForm action={createInvoiceFromTimeAction} submitLabel="Build invoice from time" pendingLabel="Building…" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Project" htmlFor={`${id}-project`}>
          <select id={`${id}-project`} name="projectId" className="select" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.hours} unbilled)
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Hourly rate (${currency})`} htmlFor={`${id}-rate`} hint="Remembered for this project.">
          <input
            id={`${id}-rate`}
            name="rate"
            className="input tabular"
            inputMode="decimal"
            key={projectId}
            defaultValue={moneyInputValue(chosen?.rate ?? defaultRate) === "0" ? "" : moneyInputValue(chosen?.rate ?? defaultRate)}
            required
          />
        </Field>
        <Field label="Time up to" htmlFor={`${id}-through`} hint="Empty takes all unbilled time.">
          <input id={`${id}-through`} name="through" type="date" className="input" />
        </Field>
      </div>
      <p className="text-body">
        One line per task, with the hours at this rate. {chosen?.clientName ? `The invoice is addressed to ${chosen.clientName}.` : "This project has no client yet, so it cannot be invoiced."}
      </p>
    </ActionForm>
  );
}

export function PaymentForm({ invoiceId, owed, today, currency }: { invoiceId: string; owed: number; today: string; currency: string }) {
  const id = useId();
  return (
    <ActionForm action={recordPaymentAction} submitLabel="Record payment" resetOnSuccess className="space-y-3">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`Amount received (${currency})`} htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" defaultValue={moneyInputValue(owed)} key={owed} required />
        </Field>
        <Field label="Received on" htmlFor={`${id}-date`}>
          <input id={`${id}-date`} name="paidOn" type="date" className="input" defaultValue={today} max={today} required />
        </Field>
        <Field label="Method" htmlFor={`${id}-method`}>
          <select id={`${id}-method`} name="method" className="select" defaultValue="Bank transfer">
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reference" htmlFor={`${id}-ref`}>
          <input id={`${id}-ref`} name="reference" className="input" maxLength={120} placeholder="Bank reference" />
        </Field>
      </div>
    </ActionForm>
  );
}

// Quotes --------------------------------------------------------------------------

export function NewQuoteForm({
  companies,
  defaultClientId,
  defaultTitle,
  dealId,
}: {
  companies: Company[];
  defaultClientId?: string | null;
  defaultTitle?: string;
  dealId?: string;
}) {
  const id = useId();
  return (
    <ActionForm action={createQuoteAction} submitLabel="Start quote" pendingLabel="Starting…" className="space-y-4">
      {dealId ? <input type="hidden" name="dealId" value={dealId} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Quote for" htmlFor={`${id}-client`}>
          <CompanySelect id={`${id}-client`} companies={companies} defaultId={defaultClientId} />
        </Field>
        <Field label="Title" htmlFor={`${id}-title`}>
          <input id={`${id}-title`} name="title" className="input" maxLength={160} required defaultValue={defaultTitle} placeholder="Website redesign" />
        </Field>
      </div>
    </ActionForm>
  );
}

export function QuoteForm({
  quote,
  lines,
  companies,
  currency,
  taxLabel,
}: {
  quote: { id: string; title: string; clientId: string; issueDate: string; validUntil: string | null; notes: string; taxBp: number };
  lines: LineInput[];
  companies: Company[];
  currency: string;
  taxLabel: string;
}) {
  const id = useId();
  return (
    <ActionForm action={saveQuoteAction} submitLabel="Save quote" className="space-y-5">
      <input type="hidden" name="id" value={quote.id} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Title" htmlFor={`${id}-title`}>
          <input id={`${id}-title`} name="title" className="input" maxLength={160} required defaultValue={quote.title} />
        </Field>
        <Field label="Quote for" htmlFor={`${id}-client`}>
          <CompanySelect id={`${id}-client`} companies={companies} defaultId={quote.clientId} />
        </Field>
        <Field label="Quote date" htmlFor={`${id}-issue`}>
          <input id={`${id}-issue`} name="issueDate" type="date" className="input" defaultValue={quote.issueDate} required />
        </Field>
        <Field label="Valid until" htmlFor={`${id}-valid`}>
          <input id={`${id}-valid`} name="validUntil" type="date" className="input" defaultValue={quote.validUntil ?? ""} />
        </Field>
      </div>
      <LineEditor lines={lines} taxBp={quote.taxBp} taxLabel={taxLabel} currency={currency} />
      <Field label="Terms and notes" htmlFor={`${id}-notes`} hint="Printed on the quote: what is included, payment stages, timing.">
        <textarea id={`${id}-notes`} name="notes" className="textarea" rows={3} maxLength={2000} defaultValue={quote.notes} />
      </Field>
    </ActionForm>
  );
}

// Expenses ------------------------------------------------------------------------

export function ExpenseForm({ projects, today, currency }: { projects: Option[]; today: string; currency: string }) {
  const id = useId();
  return (
    <ActionForm action={submitExpenseAction} submitLabel="Submit expense" resetOnSuccess className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={`Amount (${currency})`} htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" required placeholder="49.00" />
        </Field>
        <Field label="Spent on" htmlFor={`${id}-date`}>
          <input id={`${id}-date`} name="spentOn" type="date" className="input" defaultValue={today} max={today} required />
        </Field>
        <Field label="Category" htmlFor={`${id}-category`}>
          <input id={`${id}-category`} name="category" className="input" maxLength={60} required list={`${id}-categories`} placeholder="Software and subscriptions" />
          <datalist id={`${id}-categories`}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field label="Paid to" htmlFor={`${id}-vendor`}>
          <input id={`${id}-vendor`} name="vendor" className="input" maxLength={120} placeholder="Supplier or shop" />
        </Field>
        <Field label="Project" htmlFor={`${id}-project`} hint="Optional. Counts as a cost of that project.">
          <select id={`${id}-project`} name="projectId" className="select" defaultValue="">
            <option value="">Not for a project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="What it was for" htmlFor={`${id}-description`}>
          <input id={`${id}-description`} name="description" className="input" maxLength={500} />
        </Field>
      </div>
    </ActionForm>
  );
}

/** Approve with one press, or reject with a reason. */
export function ExpenseDecision({ id, who }: { id: string; who: string }) {
  const [rejecting, setRejecting] = useState(false);
  if (rejecting) {
    return (
      <ActionForm action={decideExpenseAction} submitLabel="Reject" submitClassName="btn btn-danger btn-sm" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="rejected" />
        <input name="note" className="input h-8 w-56" maxLength={300} placeholder="Reason" aria-label={`Reason for rejecting ${who}'s expense`} autoFocus />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
          Cancel
        </button>
      </ActionForm>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ActionForm action={decideExpenseAction} submitLabel="Approve" submitClassName="btn btn-primary btn-sm" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="approved" />
      </ActionForm>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRejecting(true)}>
        Reject
      </button>
    </div>
  );
}

// Settings ------------------------------------------------------------------------

export type FinanceSettings = {
  legalName: string;
  address: string;
  taxId: string;
  taxLabel: string;
  defaultTaxBp: number;
  paymentTermsDays: number;
  invoicePrefix: string;
  quotePrefix: string;
  invoiceFooter: string;
  defaultHourlyRate: number;
  currency: string;
};

export function FinanceSettingsForm({ settings }: { settings: FinanceSettings }) {
  const id = useId();
  return (
    <ActionForm action={updateFinanceSettingsAction} submitLabel="Save settings" className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Legal name" htmlFor={`${id}-legal`} hint="The name printed on quotes and invoices. Empty uses the workspace name.">
          <input id={`${id}-legal`} name="legalName" className="input" maxLength={160} defaultValue={settings.legalName} />
        </Field>
        <Field label="Tax or registration number" htmlFor={`${id}-taxid`}>
          <input id={`${id}-taxid`} name="taxId" className="input" maxLength={60} defaultValue={settings.taxId} />
        </Field>
        <Field label="Address" htmlFor={`${id}-address`} className="sm:col-span-2">
          <textarea id={`${id}-address`} name="address" className="textarea" rows={3} maxLength={500} defaultValue={settings.address} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name of the tax" htmlFor={`${id}-taxlabel`} hint="VAT, GST, Sales tax.">
          <input id={`${id}-taxlabel`} name="taxLabel" className="input" maxLength={20} required defaultValue={settings.taxLabel} />
        </Field>
        <Field label="Usual tax rate, %" htmlFor={`${id}-taxrate`} hint="Can be changed on each document.">
          <input id={`${id}-taxrate`} name="taxRate" className="input tabular" inputMode="decimal" defaultValue={taxRateText(settings.defaultTaxBp)} />
        </Field>
        <Field label="Payment terms, days" htmlFor={`${id}-terms`} hint="Sets the due date when an invoice is issued.">
          <input id={`${id}-terms`} name="paymentTermsDays" className="input tabular" inputMode="numeric" maxLength={3} required defaultValue={settings.paymentTermsDays} />
        </Field>
        <Field label={`Usual hourly rate (${settings.currency})`} htmlFor={`${id}-rate`} hint="For billing tracked time.">
          <input
            id={`${id}-rate`}
            name="defaultHourlyRate"
            className="input tabular"
            inputMode="decimal"
            defaultValue={settings.defaultHourlyRate ? moneyInputValue(settings.defaultHourlyRate) : ""}
          />
        </Field>
        <Field label="Invoice number prefix" htmlFor={`${id}-iprefix`}>
          <input id={`${id}-iprefix`} name="invoicePrefix" className="input" maxLength={10} defaultValue={settings.invoicePrefix} />
        </Field>
        <Field label="Quote number prefix" htmlFor={`${id}-qprefix`}>
          <input id={`${id}-qprefix`} name="quotePrefix" className="input" maxLength={10} defaultValue={settings.quotePrefix} />
        </Field>
      </div>
      <Field label="Invoice footer" htmlFor={`${id}-footer`} hint="Printed at the bottom of every invoice: how to pay, bank details, a thank-you.">
        <textarea id={`${id}-footer`} name="invoiceFooter" className="textarea" rows={4} maxLength={1000} defaultValue={settings.invoiceFooter} />
      </Field>
    </ActionForm>
  );
}

export function BillingDetailsForm({ client }: { client: { id: string; billingAddress: string; billingEmail: string; taxId: string } }) {
  const id = useId();
  return (
    <ActionForm action={updateBillingDetailsAction} submitLabel="Save billing details" className="space-y-4">
      <input type="hidden" name="clientId" value={client.id} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Billing email" htmlFor={`${id}-email`}>
          <input id={`${id}-email`} name="billingEmail" type="email" className="input" maxLength={200} defaultValue={client.billingEmail} />
        </Field>
        <Field label="Tax or registration number" htmlFor={`${id}-taxid`}>
          <input id={`${id}-taxid`} name="taxId" className="input" maxLength={60} defaultValue={client.taxId} />
        </Field>
        <Field label="Billing address" htmlFor={`${id}-address`} className="sm:col-span-2">
          <textarea id={`${id}-address`} name="billingAddress" className="textarea" rows={3} maxLength={500} defaultValue={client.billingAddress} />
        </Field>
      </div>
    </ActionForm>
  );
}

export function CostRateForm({ userId, name, rate }: { userId: string; name: string; rate: number | null }) {
  return (
    <ActionForm action={setCostRateAction} submitLabel="Save" submitClassName="btn btn-secondary btn-sm" className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <input
        name="costRate"
        aria-label={`Hourly cost of ${name}`}
        className="input tabular h-8 w-24"
        inputMode="decimal"
        defaultValue={moneyInputValue(rate)}
        placeholder="Not set"
      />
    </ActionForm>
  );
}

export function FinanceAccessSwitch({ userId, name, allowed }: { userId: string; name: string; allowed: boolean }) {
  return <Switch on={allowed} label={`Finance access for ${name}`} action={setFinanceAccessAction.bind(null, userId)} />;
}

export function PrintButton() {
  return (
    <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
      <Printer size={15} aria-hidden />
      Print or save as PDF
    </button>
  );
}
