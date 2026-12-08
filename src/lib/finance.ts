/**
 * Finance rules that do not touch the database: document numbers, line and
 * tax arithmetic, invoice states and ageing. Shared by server code, client
 * components and unit tests. All money is whole minor units (cents).
 */
import type { ExpenseStatus, InvoiceStatus, QuoteStatus } from "@/db/schema";
import { parseSignedMoney } from "./money";

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
};

export const EXPENSE_STATUS_LABEL: Record<ExpenseStatus, string> = {
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
};

export const EXPENSE_CATEGORIES = [
  "Software and subscriptions",
  "Advertising",
  "Contractors",
  "Travel",
  "Meals",
  "Equipment",
  "Office",
  "Other",
];

export const PAYMENT_METHODS = ["Bank transfer", "Card", "Cash", "Cheque", "PayPal", "Wise", "Other"];

/** "INV-" and 7 give "INV-0007". */
export const documentNumber = (prefix: string, n: number) => `${prefix}${String(n).padStart(4, "0")}`;

// Quantities and tax ------------------------------------------------------------

const MAX_QUANTITY = 100_000_000; // one million units, in hundredths

/** Reads "2", "1.5" or "0.25" as hundredths. Zero, negatives and more than two decimals are refused. */
export function parseQuantity(input: string): number | null {
  const cleaned = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const quantity = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return quantity > 0 && quantity <= MAX_QUANTITY ? quantity : null;
}

/** 150 gives "1.5", 200 gives "2". */
export function quantityText(quantity: number): string {
  return (quantity / 100).toFixed(2).replace(/\.?0+$/, "");
}

/** Reads a percentage such as "17.5" as basis points (1750). Must be between 0 and 100. */
export function parseTaxRate(input: string): number | null {
  const cleaned = input.trim().replace(/%$/, "").trim();
  if (cleaned === "") return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.split(".");
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bp <= 10_000 ? bp : null;
}

/** 1750 gives "17.5". */
export function taxRateText(bp: number): string {
  return (bp / 100).toFixed(2).replace(/\.?0+$/, "");
}

/** Minutes of tracked time as hours in hundredths: 90 minutes is 150. */
export const minutesToQuantity = (minutes: number) => Math.round((minutes * 100) / 60);

// Lines and totals ----------------------------------------------------------------

export type Line = { description: string; quantity: number; unitPrice: number };

export const lineAmount = (quantity: number, unitPrice: number) => Math.round((quantity * unitPrice) / 100);

/**
 * Totals for a document. Each line is rounded to a cent first and tax is
 * worked out once on the subtotal, so the printed lines always add up.
 */
export function computeTotals(lines: Pick<Line, "quantity" | "unitPrice">[], taxBp: number) {
  const amounts = lines.map((l) => lineAmount(l.quantity, l.unitPrice));
  const subtotal = amounts.reduce((sum, a) => sum + a, 0);
  const taxAmount = Math.round((Math.max(subtotal, 0) * taxBp) / 10_000);
  return { amounts, subtotal, taxAmount, total: subtotal + taxAmount };
}

const MAX_LINES = 100;

/**
 * Validates the line rows of a submitted quote or invoice form. Rows left
 * completely empty are ignored, so a spare blank row at the bottom is fine.
 */
export function parseLines(descriptions: string[], quantities: string[], prices: string[]): { lines: Line[] } | { error: string } {
  const lines: Line[] = [];
  const rows = Math.max(descriptions.length, quantities.length, prices.length);
  for (let i = 0; i < rows; i++) {
    const description = (descriptions[i] ?? "").trim();
    const quantityRaw = (quantities[i] ?? "").trim();
    const priceRaw = (prices[i] ?? "").trim();
    if (!description && !priceRaw && (quantityRaw === "" || quantityRaw === "1")) continue;
    const n = lines.length + 1;
    if (!description) return { error: `Line ${n} needs a description.` };
    if (description.length > 300) return { error: `Keep the description on line ${n} under 300 characters.` };
    const quantity = parseQuantity(quantityRaw === "" ? "1" : quantityRaw);
    if (quantity === null) return { error: `Line ${n}: enter the quantity as a number above zero, for example 1 or 7.5.` };
    const unitPrice = parseSignedMoney(priceRaw === "" ? "0" : priceRaw);
    if (unitPrice === null) return { error: `Line ${n}: enter the price as a number, for example 1200 or 85.50.` };
    lines.push({ description, quantity, unitPrice });
  }
  if (lines.length > MAX_LINES) return { error: `A document can have up to ${MAX_LINES} lines.` };
  return { lines };
}

// Invoice state and ageing ------------------------------------------------------------

/** What an invoice is to the people reading it. Part-paid and overdue are worked out, not stored. */
export type InvoiceState = "draft" | "sent" | "part_paid" | "overdue" | "paid" | "void";

export const INVOICE_STATE_LABEL: Record<InvoiceState, string> = {
  draft: "Draft",
  sent: "Sent",
  part_paid: "Part paid",
  overdue: "Overdue",
  paid: "Paid",
  void: "Void",
};

type InvoiceLike = { status: InvoiceStatus; total: number; amountPaid: number; dueDate: string | null };

export function invoiceState(invoice: InvoiceLike, today: string): InvoiceState {
  if (invoice.status !== "sent") return invoice.status;
  if (invoice.dueDate !== null && invoice.dueDate < today) return "overdue";
  return invoice.amountPaid > 0 ? "part_paid" : "sent";
}

/** What is still owed. Zero for drafts, void invoices and anything fully paid. */
export function balanceDue(invoice: Pick<InvoiceLike, "status" | "total" | "amountPaid">): number {
  return invoice.status === "sent" ? Math.max(invoice.total - invoice.amountPaid, 0) : 0;
}

export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const AGING_LABEL: Record<AgingBucket, string> = {
  current: "Not due yet",
  d1_30: "1 to 30 days late",
  d31_60: "31 to 60 days late",
  d61_90: "61 to 90 days late",
  d90_plus: "Over 90 days late",
};

export function agingBucket(dueDate: string | null, today: string): AgingBucket {
  const late = dueDate === null ? 0 : daysBetween(dueDate, today);
  if (late <= 0) return "current";
  if (late <= 30) return "d1_30";
  if (late <= 60) return "d31_60";
  if (late <= 90) return "d61_90";
  return "d90_plus";
}

export type AgingRow = { clientId: string; clientName: string; total: number } & Record<AgingBucket, number>;

/** Unpaid balances grouped by client and by how late they are, largest debt first. */
export function ageReceivables(
  open: { clientId: string; clientName: string; balance: number; dueDate: string | null }[],
  today: string,
): { rows: AgingRow[]; totals: Record<AgingBucket, number> & { total: number } } {
  const blank = () => ({ current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 });
  const byClient = new Map<string, AgingRow>();
  const totals = blank();
  for (const item of open) {
    if (item.balance <= 0) continue;
    const bucket = agingBucket(item.dueDate, today);
    let row = byClient.get(item.clientId);
    if (!row) {
      row = { clientId: item.clientId, clientName: item.clientName, ...blank() };
      byClient.set(item.clientId, row);
    }
    row[bucket] += item.balance;
    row.total += item.balance;
    totals[bucket] += item.balance;
    totals.total += item.balance;
  }
  return { rows: [...byClient.values()].sort((a, b) => b.total - a.total || a.clientName.localeCompare(b.clientName)), totals };
}

/** The `count` months ending with the month of `iso`, oldest first, as "YYYY-MM". */
export function monthsEndingAt(iso: string, count: number): string[] {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7)) - 1;
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(year, month - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** Profit as a share of revenue, 0 to 100 (or negative), or null when there is no revenue. */
export function marginPercent(revenue: number, cost: number): number | null {
  return revenue > 0 ? Math.round(((revenue - cost) / revenue) * 100) : null;
}
