/**
 * Removes one person's two-factor set-up from the command line, for an owner
 * who has lost both their phone and their recovery codes and has nobody above
 * them to reset it in the app. Needs access to the server and the database.
 *
 *   npm run auth:reset-2fa -- owner@example.com
 */
import "./env";
import { eq } from "drizzle-orm";
import { db, pool } from "../src/db/client";
import { auditLog, recoveryCodes, sessions, users } from "../src/db/schema";

async function main(): Promise<void> {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!email) throw new Error("Give the person's email: npm run auth:reset-2fa -- name@example.com");
  const [user] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.email, email)).limit(1);
  if (!user) throw new Error(`No account has the email ${email}.`);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, user.id));
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx.insert(auditLog).values({ actorId: null, action: "user.two_factor_reset", entityType: "user", entityId: user.id, summary: `two-factor sign-in for ${user.name} was reset from the server command line` });
  });
  console.log(`Two-factor sign-in is removed for ${user.name}. They are signed out and set it up again at next sign-in.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
