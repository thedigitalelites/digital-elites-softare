import { api, page } from "@/lib/api/handler";
import { personOut } from "@/lib/api/serialize";
import { listDirectory } from "@/lib/people-data";

/** The team directory: names, email addresses, job titles. Nothing about pay, leave or HR notes. */
export const GET = api({ scope: "people:read" }, async (ctx) => {
  const rows = await listDirectory(ctx.user);
  return page(ctx, rows, personOut);
});
