import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { workspace } from "@/db/schema";
import { api, notFound, pathId } from "@/lib/api/handler";
import { invoiceOut } from "@/lib/api/serialize";
import { documentNumber } from "@/lib/finance";
import { getInvoice } from "@/lib/finance-data";

export const GET = api({ area: "invoices" }, async (ctx) => {
  const found = await getInvoice(ctx.user, pathId(ctx.params.id, "That invoice"));
  if (!found) throw notFound("That invoice");
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  return {
    data: {
      ...invoiceOut(found.invoice, (n) => documentNumber(ws?.invoicePrefix ?? "INV-", n), ws?.currency ?? "USD"),
      notes: found.invoice.notes,
      lines: found.lines.map((line) => ({ description: line.description, quantity: (line.quantity / 100).toString(), unit_price: (line.unitPrice / 100).toFixed(2), amount: (line.amount / 100).toFixed(2) })),
    },
  };
});
