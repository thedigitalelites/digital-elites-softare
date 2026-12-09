import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db/client";
import { intakeHits } from "@/db/schema";

/** The caller's address as the proxy reports it, hashed so raw addresses are not stored. */
export async function callerKey(): Promise<string> {
  const h = await headers();
  const address = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}

/**
 * Counts one attempt under the key and says whether it is within the limit.
 * Used for the pages anyone can reach: password reset requests and invitation links.
 */
export async function withinLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  await db.delete(intakeHits).where(lt(intakeHits.createdAt, new Date(now - 86_400_000)));
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(intakeHits)
    .where(and(eq(intakeHits.key, key), gte(intakeHits.createdAt, new Date(now - windowMs))));
  if ((row?.n ?? 0) >= max) return false;
  await db.insert(intakeHits).values({ key });
  return true;
}
