import { api, page } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { contactOut } from "@/lib/api/serialize";
import { listContacts } from "@/lib/sales-data";

export const GET = api({ area: "contacts" }, async (ctx) => {
  const rows = await listContacts(ctx.user, { q: ctx.url.searchParams.get("q") ?? undefined });
  const custom = await customFor(ctx.user, "contact");
  return page(ctx, rows, (row) => contactOut(row, custom));
});
