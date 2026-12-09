import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db/client";
import { imports } from "@/db/schema";
import { can } from "@/lib/access";
import { getCurrentUser, isReady } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { isUuid } from "@/lib/urls";

/** The import's report as a CSV file: one line for everything skipped or changed on the way in. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  const user = await getCurrentUser();
  if (!user || !isReady(user) || !can(user, "settings", "edit")) return new Response("Not found", { status: 404 });
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const [row] = await db.select({ report: imports.report, fileName: imports.fileName }).from(imports).where(eq(imports.id, id)).limit(1);
  if (!row) return new Response("Not found", { status: 404 });
  const csv = toCsv([["What", "Which", "Why"], ...row.report.map((line) => [line.kind, line.item, line.reason])]);
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="import-report.csv"', "Cache-Control": "no-store" } });
}
