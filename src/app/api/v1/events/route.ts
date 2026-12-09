import { api } from "@/lib/api/handler";
import { eventsAfter } from "@/lib/api/queries";
import { pageSize } from "@/lib/api/tokens";
import { eventArea, eventOut } from "@/lib/automation/output";
import { can, seesMoney } from "@/lib/permissions";

/**
 * What happened, oldest first, for polling. Pass the last `sequence` you saw
 * as `after`. Each event is returned only if the caller may see the kind of
 * record it is about, and money is left out for callers who may not see it.
 */
export const GET = api({ scope: "events:read" }, async (ctx) => {
  const after = Number(ctx.url.searchParams.get("after") ?? 0);
  const limit = pageSize(ctx.url.searchParams.get("limit"));
  const rows = await eventsAfter(Number.isInteger(after) && after >= 0 ? after : 0, limit);
  const visible = rows.filter((event) => {
    const area = eventArea(event.entityType);
    return area !== null && area !== "settings" && can(ctx.user, area);
  });
  return {
    data: visible.map((event) => eventOut(event, (area) => seesMoney(ctx.user, area))),
    // Move on by what was read, not by what was visible, so hidden events are not asked for again.
    last_sequence: rows.length > 0 ? rows[rows.length - 1].seq : after,
    more: rows.length === limit,
  };
});
