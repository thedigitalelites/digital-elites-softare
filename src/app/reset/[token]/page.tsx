import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { NewPasswordForm } from "@/components/auth-forms";
import { findToken } from "@/lib/tokens";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

export default async function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = await findToken(token, "reset");
  const back = (
    <Link href="/forgot" className="link">
      Ask for a new link
    </Link>
  );
  if (!valid) {
    return (
      <AuthShell title="This link no longer works" intro="Reset links work once and expire after an hour." footer={back}>
        <p className="alert alert-error">The link has expired or was already used.</p>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Choose a new password" intro="After saving you are signed out everywhere and sign in again with the new password.">
      <NewPasswordForm token={token} purpose="reset" />
    </AuthShell>
  );
}
