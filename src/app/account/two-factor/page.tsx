import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { AuthShell } from "@/components/auth-shell";
import { DisableTwoFactorForm, LogoutButton, RegenerateCodesForm, TwoFactorConfirmForm, TwoFactorStartButton } from "@/components/auth-forms";
import { db } from "@/db/client";
import { recoveryCodes, users } from "@/db/schema";
import { homeFor, requireUser } from "@/lib/auth";
import { requiresTwoFactor } from "@/lib/permissions";
import { decrypt } from "@/lib/secret";
import { groupSecret, otpauthUri } from "@/lib/totp";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Two-factor sign-in" };

export default async function TwoFactorPage() {
  const user = await requireUser();
  const home = homeFor(user.role);
  const required = requiresTwoFactor(user);
  const footer = (
    <span className="flex items-center gap-3">
      {user.mustSetUpTwoFactor ? null : (
        <Link href="/account" className="link">
          Back to your account
        </Link>
      )}
      <LogoutButton className="btn btn-secondary btn-sm" />
    </span>
  );

  if (user.twoFactorOn) {
    const unused = (await db.select({ usedAt: recoveryCodes.usedAt }).from(recoveryCodes).where(eq(recoveryCodes.userId, user.id))).filter((c) => c.usedAt === null).length;
    return (
      <AuthShell title="Two-factor sign-in is on" intro="Signing in needs your password and a code from your authenticator app." footer={footer}>
        <section className="mb-8" aria-labelledby="tf-recovery">
          <h2 id="tf-recovery" className="section-title">
            Recovery codes
          </h2>
          <p className="hint mb-3">
            You have {unused} unused recovery {unused === 1 ? "code" : "codes"}. Replace them if you have lost them or are running low.
          </p>
          <RegenerateCodesForm />
        </section>
        <section aria-labelledby="tf-off">
          <h2 id="tf-off" className="section-title">
            {required ? "Move to a new phone" : "Switch off"}
          </h2>
          <p className="hint mb-3">
            {required
              ? "Your role requires two-factor sign-in. Removing this set-up takes you straight to setting it up again, for example on a new phone."
              : "Your account will then be protected by your password alone."}
          </p>
          <DisableTwoFactorForm required={required} />
        </section>
      </AuthShell>
    );
  }

  const [row] = await db.select({ totpSecret: users.totpSecret }).from(users).where(eq(users.id, user.id)).limit(1);
  const secret = row?.totpSecret ? decrypt(row.totpSecret, "totp") : null;
  const intro = required
    ? "Your role requires two-factor sign-in, so set it up before you continue. You need an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password."
    : "Add a second step to signing in: a code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.";

  if (!secret) {
    return (
      <AuthShell title="Set up two-factor sign-in" intro={intro} footer={footer}>
        <TwoFactorStartButton />
      </AuthShell>
    );
  }

  const ws = await getWorkspace();
  const uri = otpauthUri(ws?.name ?? "The Digital Elites", user.email, secret);
  const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: "M" });
  return (
    <AuthShell title="Set up two-factor sign-in" intro={intro} footer={footer}>
      <TwoFactorConfirmForm
        continueHref={home}
        before={
          <ol className="mb-6 list-decimal space-y-4 pl-5 text-body">
            <li>
              Open your authenticator app, add an account, and scan this square.
              {/* A data: image made on the server from the person's own secret. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR code to scan with your authenticator app" width={220} height={220} className="mt-3 rounded-lg border border-line-strong" />
              <span className="mt-3 block text-[0.92rem] text-muted">
                Cannot scan? Type this key into the app instead:
                <span className="tabular mt-1 block break-all font-semibold text-ink" data-totp-key>
                  {groupSecret(secret)}
                </span>
              </span>
            </li>
            <li>Enter the 6-digit code the app now shows.</li>
          </ol>
        }
      />
    </AuthShell>
  );
}
