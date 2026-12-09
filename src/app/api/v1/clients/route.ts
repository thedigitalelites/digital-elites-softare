import { api, page } from "@/lib/api/handler";
import { clientOut } from "@/lib/api/serialize";
import { seesProspects } from "@/lib/access";
import { listClients } from "@/lib/data";

export const GET = api({ area: "clients" }, async (ctx) => {
  // Prospects belong to the pipeline: they are listed only for callers who can see deals.
  const rows = await listClients({ lifecycle: seesProspects(ctx.user) ? "all" : "client" });
  return page(ctx, rows, (row) => clientOut(row));
});
