import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { workspace } from "@/db/schema";
import { api, page } from "@/lib/api/handler";
import { invoiceOut } from "@/lib/api/serialize";
import { documentNumber } from "@/lib/finance";
import { listInvoices } from "@/lib/finance-data";
import { todayInZone } from "@/lib/format";

const FILTERS = ["all", "draft", "unpaid", "overdue", "paid", "void"] as const;

export const GET = api({ area: "invoices" }, async (ctx) => {
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  const filter = FILTERS.find((f) => f === ctx.url.searchParams.get("status")) ?? "all";
  const rows = await listInvoices(ctx.user, { filter, today: todayInZone(ws?.timezone ?? "UTC") });
  return page(ctx, rows, (row) => invoiceOut(row, (n) => documentNumber(ws?.invoicePrefix ?? "INV-", n), ws?.currency ?? "USD"));
});
