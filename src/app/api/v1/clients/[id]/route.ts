import { api, notFound, pathId } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { clientOut } from "@/lib/api/serialize";
import { seesProspects } from "@/lib/access";
import { getClient } from "@/lib/data";

export const GET = api({ area: "clients" }, async (ctx) => {
  const found = await getClient(pathId(ctx.params.id, "That client"));
  if (!found || (found.client.lifecycle === "prospect" && !seesProspects(ctx.user))) throw notFound("That client");
  return { data: clientOut(found.client, await customFor(ctx.user, "client")) };
});
