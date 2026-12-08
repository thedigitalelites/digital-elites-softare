import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { LogoutButton, PasswordForm } from "@/components/auth-forms";
import { homeFor, requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage() {
  const user = await requireUser();

  return (
    <AuthShell
      title={user.mustChangePassword ? "Choose your password" : "Change your password"}
      intro={
        user.mustChangePassword
          ? `Welcome, ${user.name}. You signed in with a temporary password, so pick your own before you continue.`
          : `Signed in as ${user.email}.`
      }
      footer={
        <span className="flex items-center gap-3">
          {user.mustChangePassword ? null : (
            <Link href={homeFor(user.role)} className="link">
              Back to the app
            </Link>
          )}
          <LogoutButton className="btn btn-secondary btn-sm" />
        </span>
      }
    >
      <PasswordForm />
    </AuthShell>
  );
}
