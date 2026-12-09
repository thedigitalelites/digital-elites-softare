import { api, notFound, pathId } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { projectOut } from "@/lib/api/serialize";
import { getProject } from "@/lib/data";
import { seesMoney } from "@/lib/permissions";

export const GET = api({ area: "projects" }, async (ctx) => {
  const project = await getProject(ctx.user, pathId(ctx.params.id, "That project"));
  if (!project) throw notFound("That project");
  // The agreed fee and rate are money on the client's record: sent only to callers who may see money there.
  return { data: projectOut(project, project, seesMoney(ctx.user, "clients"), await customFor(ctx.user, "project")) };
});
