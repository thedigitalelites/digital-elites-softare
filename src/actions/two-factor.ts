"use server";

import { and, eq, isNull, lt, or } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db/client";
import { recoveryCodes, users } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { fail, type FormState } from "@/lib/forms";
import { verifyPassword } from "@/lib/password";
import { decrypt, encrypt } from "@/lib/secret";
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, verifyTotp } from "@/lib/totp";

async function storeRecoveryCodes(userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    await tx.insert(recoveryCodes).values(codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })));
  });
  return codes;
}

/** Creates the secret the authenticator app will hold. Nothing is switched on until a code from the app is confirmed. */
export async function startTwoFactorSetupAction(): Promise<FormState> {
  const user = await requireUser();
  if (user.twoFactorOn) return fail("Two-factor sign-in is already on.");
  await db.update(users).set({ totpSecret: encrypt(generateTotpSecret(), "totp"), totpLastStep: null }).where(eq(users.id, user.id));
  refresh();
  return {};
}

/** Switches two-factor sign-in on once the person proves the app is set up, and returns their recovery codes. */
export async function confirmTwoFactorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (user.twoFactorOn) return fail("Two-factor sign-in is already on.");
  const [row] = await db.select({ totpSecret: users.totpSecret }).from(users).where(eq(users.id, user.id)).limit(1);
  const secret = row?.totpSecret ? decrypt(row.totpSecret, "totp") : null;
  if (!secret) return fail("Start the set-up again to get a new code to scan.");
  const step = verifyTotp(secret, String(formData.get("code") ?? ""), new Date());
  if (step === null) return fail("That code is not right. Enter the 6 digits the app shows now, and check your phone's clock is correct.");
  await db.update(users).set({ totpEnabledAt: new Date(), totpLastStep: step }).where(eq(users.id, user.id));
  const codes = await storeRecoveryCodes(user.id);
  await audit({ actorId: user.id, action: "user.two_factor_on", entityType: "user", entityId: user.id, summary: "switched on two-factor sign-in" });
  // No refresh here: the page must stay as it is so the recovery codes can be shown, once.
  return { ok: "Two-factor sign-in is on.", codes };
}

async function currentCodeIsValid(userId: string, code: string): Promise<boolean> {
  const [row] = await db.select({ totpSecret: users.totpSecret, totpLastStep: users.totpLastStep }).from(users).where(eq(users.id, userId)).limit(1);
  const secret = row?.totpSecret ? decrypt(row.totpSecret, "totp") : null;
  if (!secret) return false;
  const step = verifyTotp(secret, code, new Date(), row?.totpLastStep ?? null);
  if (step === null) return false;
  // Claimed in one statement, so a code cannot be used twice by two requests at once.
  const claimed = await db
    .update(users)
    .set({ totpLastStep: step })
    .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
    .returning({ id: users.id });
  return claimed.length === 1;
}

/** Replaces the recovery codes. Needs a current code from the app. */
export async function regenerateRecoveryCodesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!user.twoFactorOn) return fail("Two-factor sign-in is not on.");
  if (!(await currentCodeIsValid(user.id, String(formData.get("code") ?? "")))) return fail("That code is not right.");
  const codes = await storeRecoveryCodes(user.id);
  await audit({ actorId: user.id, action: "user.recovery_codes", entityType: "user", entityId: user.id, summary: "replaced their two-factor recovery codes" });
  return { ok: "New recovery codes are ready. The old ones no longer work.", codes };
}

/** Switches two-factor sign-in off, where the person's role allows that. Needs their password and a current code. */
export async function disableTwoFactorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!user.twoFactorOn) return fail("Two-factor sign-in is not on.");
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row || !(await verifyPassword(String(formData.get("password") ?? ""), row.passwordHash))) return fail("Your password is not correct.");
  if (!(await currentCodeIsValid(user.id, String(formData.get("code") ?? "")))) return fail("That code is not right.");
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, user.id));
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    await audit({ actorId: user.id, action: "user.two_factor_off", entityType: "user", entityId: user.id, summary: "switched off two-factor sign-in" }, tx);
  });
  refresh();
  return { ok: "Two-factor sign-in is off." };
}
