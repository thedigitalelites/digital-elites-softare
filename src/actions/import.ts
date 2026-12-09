"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { imports } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import type { CuExport } from "@/lib/clickup";
import { fail, zId, type FormState } from "@/lib/forms";
import { finishImport, runImport } from "@/lib/ops/import";
import { getToday } from "@/lib/workspace";

/** Carries out an import that has been previewed. */
export async function runImportAction(importId: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(importId).success) return fail("That import no longer exists.");
  const [row] = await db.select().from(imports).where(eq(imports.id, importId)).limit(1);
  if (!row) return fail("That import no longer exists.");
  if (row.status !== "preview") return fail("This import has already run.");
  const source = row.snapshot as CuExport;
  if (!Array.isArray(source?.tasks)) return fail("The export behind this import is no longer stored. Upload it again.");
  const { today } = await getToday();
  const result = await runImport(user, source, today);
  if (!result.ok) {
    await finishImport(importId, "failed", {}, [{ kind: "import", item: row.fileName || "ClickUp", reason: result.error }]);
    refresh();
    return fail(result.error);
  }
  await finishImport(importId, "done", result.value.summary, result.value.report);
  refresh();
  const { tasks, subtasks } = result.value.summary;
  return { ok: `Imported ${tasks} task${tasks === 1 ? "" : "s"} and ${subtasks} subtask${subtasks === 1 ? "" : "s"}.` };
}

/** Throws away a preview that will not be imported. */
export async function discardImportAction(importId: string): Promise<FormState> {
  await requireCan("settings", "edit");
  if (!zId.safeParse(importId).success) return fail("That import no longer exists.");
  const [row] = await db.select({ status: imports.status }).from(imports).where(eq(imports.id, importId)).limit(1);
  if (!row) return fail("That import no longer exists.");
  if (row.status !== "preview") return fail("This import has already run, so its record is kept.");
  await db.delete(imports).where(eq(imports.id, importId));
  redirect("/admin/import");
}
