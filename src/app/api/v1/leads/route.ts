import { Created, api, invalid, page, readBody } from "@/lib/api/handler";
import { customFor } from "@/lib/api/queries";
import { leadOut } from "@/lib/api/serialize";
import { createLead } from "@/lib/ops/sales";
import { getLead, listLeads } from "@/lib/sales-data";

const STATUSES = ["new", "working", "converted", "disqualified"] as const;

export const GET = api({ area: "contacts" }, async (ctx) => {
  const status = STATUSES.find((s) => s === ctx.url.searchParams.get("status"));
  const rows = await listLeads(ctx.user, { status: status ?? "all" });
  const custom = await customFor(ctx.user, "lead");
  return page(ctx, rows, (row) => leadOut(row, custom));
});

export const POST = api({ area: "contacts", action: "create" }, async (ctx) => {
  const body = await readBody(ctx.request);
  const text = (key: string): string => {
    const value = body[key];
    if (value === undefined || value === null) return "";
    if (typeof value !== "string") throw invalid(`${key} must be text.`);
    return value;
  };
  if (!text("name").trim()) throw invalid("name is required.");
  const result = await createLead(ctx.actor, { name: text("name"), email: text("email"), phone: text("phone"), companyName: text("company"), source: text("source") || `API: ${ctx.token.name}`, message: text("message") });
  if (!result.ok) throw invalid(result.error);
  const found = await getLead(ctx.user, result.value.id);
  if (!found) throw invalid("The lead was created but could not be read back.");
  return new Created(leadOut(found.lead, await customFor(ctx.user, "lead")));
});
