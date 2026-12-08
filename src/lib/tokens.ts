/**
 * Single-use tokens for invitation links, password-reset links and the step
 * between a correct password and the two-factor code. The raw token goes to
 * the person; only its SHA-256 is stored.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { authTokens } from "@/db/schema";

export type TokenKind = "invite" | "reset" | "mfa";

export const INVITE_HOURS = 72;
export const RESET_MINUTES = 60;
export const MFA_MINUTES = 10;

const TTL_MS: Record<TokenKind, number> = {
  invite: INVITE_HOURS * 3_600_000,
  reset: RESET_MINUTES * 60_000,
  mfa: MFA_MINUTES * 60_000,
};

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * Issues a token and returns the raw value. Earlier unused tokens of the same
 * kind for the person stop working, so only the newest link is live.
 */
export async function issueToken(input: { userId: string; kind: TokenKind; createdBy?: string | null }, tx?: Tx): Promise<string> {
  const runner = tx ?? db;
  const token = randomBytes(32).toString("base64url");
  await runner.delete(authTokens).where(and(eq(authTokens.userId, input.userId), eq(authTokens.kind, input.kind), isNull(authTokens.usedAt)));
  await runner.insert(authTokens).values({
    userId: input.userId,
    kind: input.kind,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + TTL_MS[input.kind]),
    createdBy: input.createdBy ?? null,
  });
  return token;
}

/** The token row when it exists, is of the kind asked for, is unused and has not expired. */
export async function findToken(token: string, kind: TokenKind, tx?: Tx) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await (tx ?? db)
    .select()
    .from(authTokens)
    .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.kind, kind), isNull(authTokens.usedAt), gt(authTokens.expiresAt, sql`now()`)))
    .limit(1);
  return row ?? null;
}

/** Marks a token used. Returns false when someone else used it first. */
export async function consumeToken(id: string, tx?: Tx): Promise<boolean> {
  const rows = await (tx ?? db)
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(authTokens.id, id), isNull(authTokens.usedAt)))
    .returning({ id: authTokens.id });
  return rows.length === 1;
}

/** Removes tokens that are used or expired more than a week ago. Run by the worker. */
export async function purgeOldTokens(): Promise<number> {
  const cutoff = new Date(Date.now() - 7 * 86_400_000);
  const rows = await db
    .delete(authTokens)
    .where(or(lt(authTokens.expiresAt, cutoff), lt(authTokens.usedAt, cutoff)))
    .returning({ id: authTokens.id });
  return rows.length;
}
