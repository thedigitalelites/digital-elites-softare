import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "@/components/auth-forms";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { one, type SearchParams } from "@/lib/urls";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [ws, user, sp] = await Promise.all([getWorkspace(), getCurrentUser(), searchParams]);
  if (!ws) redirect("/setup");
  if (user) redirect(user.mustChangePassword ? "/account" : homeFor(user.role));
  const note = one(sp.reset) === "1" ? "Your password is changed. Sign in with the new one." : one(sp.expired) === "1" ? "That took too long. Sign in again to get a new code prompt." : null;

  return (
    <AuthShell
      title="Sign in"
      intro={`Use the email and password for your ${ws.name} account.`}
      footer={
        <Link href="/forgot" className="link">
          Forgot your password?
        </Link>
      }
    >
      {note ? (
        <p role="status" className="alert alert-ok mb-4">
          {note}
        </p>
      ) : null}
      <LoginForm />
    </AuthShell>
  );
}
