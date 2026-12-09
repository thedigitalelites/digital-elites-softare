import { api, page } from "@/lib/api/handler";
import { projectOut } from "@/lib/api/serialize";
import { listProjects } from "@/lib/data";

export const GET = api({ area: "projects" }, async (ctx) => {
  const rows = await listProjects(ctx.user, { includeArchived: ctx.url.searchParams.get("archived") === "true" });
  return page(ctx, rows, (row) => projectOut(row));
});
