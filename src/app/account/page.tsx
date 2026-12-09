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
      title={user.mustChangePassword ? "Choose your password" : "Your account"}
      intro={
        user.mustChangePassword
          ? `Welcome, ${user.name}. You signed in with a temporary password, so pick your own before you continue.`
          : `Signed in as ${user.email}. Your role is ${user.roleName}.`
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
      {user.mustChangePassword ? null : (
        <ul className="mb-8 divide-y divide-line border-y border-line">
          <li className="flex items-center justify-between gap-3 py-2.5">
            <span>
              <span className="font-semibold text-ink">Two-factor sign-in</span>
              <span className="block text-[0.92rem] text-muted">{user.twoFactorOn ? "On" : user.mustSetUpTwoFactor ? "Required for your role, not set up" : "Off"}</span>
            </span>
            <Link href="/account/two-factor" className="btn btn-secondary btn-sm">
              {user.twoFactorOn ? "Manage" : "Set up"}
            </Link>
          </li>
          {user.role === "client" ? null : (
          <li className="flex items-center justify-between gap-3 py-2.5">
            <span>
              <span className="font-semibold text-ink">Notifications</span>
              <span className="block text-[0.92rem] text-muted">What reaches you in the app, by email and on this device</span>
            </span>
            <Link href="/account/notifications" className="btn btn-secondary btn-sm">
              Choose
            </Link>
          </li>
          )}
          {user.role === "client" ? null : (
          <li className="flex items-center justify-between gap-3 py-2.5">
            <span>
              <span className="font-semibold text-ink">API tokens</span>
              <span className="block text-[0.92rem] text-muted">Let a script or tool act as you, within what your role allows</span>
            </span>
            <Link href="/account/api-tokens" className="btn btn-secondary btn-sm">
              Manage
            </Link>
          </li>
          )}
        </ul>
      )}
      <h2 className="section-title mb-3">{user.mustChangePassword ? "Password" : "Change your password"}</h2>
      <PasswordForm />
    </AuthShell>
  );
}
