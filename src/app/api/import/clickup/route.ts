import { connection } from "next/server";
import { db } from "@/db/client";
import { imports } from "@/db/schema";
import { can } from "@/lib/access";
import { getCurrentUser, isReady } from "@/lib/auth";
import { MAX_IMPORT_BYTES, readClickUpCsv, readClickUpJson, type CuExport } from "@/lib/clickup";
import { ClickUpProblem, fetchClickUp } from "@/lib/clickup-api";
import { getToday } from "@/lib/workspace";

const back = (request: Request, path: string) => new Response(null, { status: 303, headers: { Location: new URL(path, request.url).pathname + new URL(path, request.url).search, "Cache-Control": "no-store" } });
const refuse = (request: Request, message: string) => back(request, `/admin/import?error=${encodeURIComponent(message)}`);

/**
 * Reads a ClickUp export (a CSV or JSON file, or the API with a token) and
 * stores it as a dry run. Nothing is written to projects or tasks here: the
 * person looks at the preview first and starts the import from there.
 */
export async function POST(request: Request) {
  await connection();
  const user = await getCurrentUser();
  if (!user || !isReady(user)) return back(request, "/login");
  if (!can(user, "settings", "edit")) return refuse(request, "Only people who manage settings can import.");

  // The session cookie is SameSite=Lax, which already keeps other sites from posting here; this is a second lock.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (origin && host && new URL(origin).host !== host) return new Response("This request did not come from the app.", { status: 403 });

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_IMPORT_BYTES + 100_000) return refuse(request, "That file is larger than 25 MB. Export one Space at a time.");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse(request, "The upload could not be read. Try again.");
  }
  const { timezone } = await getToday();
  let source: "clickup_csv" | "clickup_json" | "clickup_api";
  let fileName = "";
  let data: CuExport;

  if (form.get("mode") === "api") {
    const token = String(form.get("token") ?? "").trim();
    if (!token) return refuse(request, "Paste a ClickUp personal token.");
    try {
      data = await fetchClickUp(token, timezone, { comments: form.get("comments") === "on" });
    } catch (err) {
      if (err instanceof ClickUpProblem) return refuse(request, err.message);
      throw err;
    }
    source = "clickup_api";
    fileName = "ClickUp API";
  } else {
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return refuse(request, "Choose the CSV or JSON file exported from ClickUp.");
    if (file.size > MAX_IMPORT_BYTES) return refuse(request, "That file is larger than 25 MB. Export one Space at a time.");
    const text = await file.text();
    fileName = file.name.slice(0, 200);
    const looksJson = /\.json$/i.test(file.name) || /^\s*[[{]/.test(text.slice(0, 200));
    source = looksJson ? "clickup_json" : "clickup_csv";
    data = looksJson ? readClickUpJson(text, timezone) : readClickUpCsv(text, timezone);
  }

  if (data.tasks.length === 0) return refuse(request, data.report[0]?.reason ?? "No tasks were found in that export.");
  const [row] = await db.insert(imports).values({ source, fileName, status: "preview", snapshot: data, createdBy: user.id }).returning({ id: imports.id });
  return back(request, `/admin/import/${row.id}`);
}
