import "server-only";
import { eq } from "drizzle-orm";
import { io } from "next/cache";
import { cache } from "react";
import { db } from "@/db/client";
import { workspace } from "@/db/schema";
import { todayInZone } from "./format";

export type Workspace = typeof workspace.$inferSelect;

/** The single workspace row, or null before first-run setup. Deduplicated per request. */
export const getWorkspace = cache(async (): Promise<Workspace | null> => {
  const rows = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  return rows[0] ?? null;
});

/** Today's date in the workspace time zone, with the settings that date maths needs. */
export async function getToday(): Promise<{ today: string; timezone: string; weekStartsOn: number }> {
  const ws = await getWorkspace();
  // The current date must never be baked into a prerendered shell.
  await io();
  const timezone = ws?.timezone ?? "UTC";
  return { today: todayInZone(timezone), timezone, weekStartsOn: ws?.weekStartsOn ?? 1 };
}
