import { api, notFound, pathId } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { dealOut } from "@/lib/api/serialize";
import { seesMoney } from "@/lib/permissions";
import { getDeal } from "@/lib/sales-data";

export const GET = api({ area: "deals" }, async (ctx) => {
  const deal = await getDeal(ctx.user, pathId(ctx.params.id, "That deal"));
  if (!deal) throw notFound("That deal");
  return { data: dealOut(deal, seesMoney(ctx.user, "deals"), await customFor(ctx.user, "deal")) };
});
