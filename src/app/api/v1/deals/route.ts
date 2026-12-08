import { api, page } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { dealOut } from "@/lib/api/serialize";
import { seesMoney } from "@/lib/permissions";
import { listDeals } from "@/lib/sales-data";

const STATUSES = ["open", "won", "lost", "all"] as const;

export const GET = api({ area: "deals" }, async (ctx) => {
  const status = STATUSES.find((s) => s === ctx.url.searchParams.get("status")) ?? "all";
  const rows = await listDeals(ctx.user, { status });
  const money = seesMoney(ctx.user, "deals");
  const custom = await customFor(ctx.user, "deal");
  return page(ctx, rows, (row) => dealOut(row, money, custom));
});
