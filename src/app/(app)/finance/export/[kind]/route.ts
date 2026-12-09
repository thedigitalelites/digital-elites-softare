import { can } from "@/lib/access";
import { audit } from "@/lib/audit";
import { getCurrentUser, isReady } from "@/lib/auth";
import { toCsv, type CsvCell } from "@/lib/csv";
import { EXPENSE_STATUS_LABEL, INVOICE_STATE_LABEL, balanceDue, documentNumber, invoiceState } from "@/lib/finance";
import { exportFinance } from "@/lib/finance-data";
import { getToday, getWorkspace } from "@/lib/workspace";

/** CSV downloads for the accountant: issued invoices, payments and expenses. Finance access only. */
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const user = await getCurrentUser();
  const { kind } = await params;
  if (kind !== "invoices" && kind !== "payments" && kind !== "expenses") return new Response("Not found", { status: 404 });
  if (!user || !isReady(user) || !can(user, kind === "expenses" ? "expenses" : "invoices", "export")) return new Response("Not found", { status: 404 });
  const [data, ws, { today }] = await Promise.all([exportFinance(user, kind), getWorkspace(), getToday()]);
  const prefix = ws?.invoicePrefix ?? "INV-";
  const currency = ws?.currency ?? "";

  let rows: CsvCell[][];
  if (data.kind === "invoices") {
    rows = [
      ["Invoice", "Status", "Client", "Client tax number", "Project", "Invoice date", "Due date", "Subtotal", "Tax rate %", "Tax", "Total", "Paid", "Still owed", "Currency"],
      ...data.rows.map((r) => [
        documentNumber(prefix, r.number ?? 0),
        INVOICE_STATE_LABEL[invoiceState(r, today)],
        r.clientName,
        r.clientTaxId,
        r.projectName,
        r.issueDate,
        r.dueDate,
        r.subtotal / 100,
        r.taxBp / 100,
        r.taxAmount / 100,
        r.total / 100,
        r.amountPaid / 100,
        balanceDue(r) / 100,
        currency,
      ]),
    ];
  } else if (data.kind === "payments") {
    rows = [
      ["Received on", "Invoice", "Client", "Amount", "Currency", "Method", "Reference"],
      ...data.rows.map((r) => [r.paidOn, documentNumber(prefix, r.invoiceNumber ?? 0), r.clientName, r.amount / 100, currency, r.method, r.reference]),
    ];
  } else {
    rows = [
      ["Date", "Who", "Category", "Paid to", "Description", "Project", "Amount", "Currency", "Status", "Decision note"],
      ...data.rows.map((r) => [r.spentOn, r.userName, r.category, r.vendor, r.description, r.projectName, r.amount / 100, currency, EXPENSE_STATUS_LABEL[r.status], r.decisionNote]),
    ];
  }

  await audit({
    actorId: user.id,
    action: `${kind.slice(0, -1)}.export`,
    entityType: kind === "invoices" ? "invoice" : kind === "payments" ? "payment" : "expense",
    entityId: "export",
    summary: `exported ${rows.length - 1} ${kind} to a file`,
  });

  return new Response(`﻿${toCsv(rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${kind}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
