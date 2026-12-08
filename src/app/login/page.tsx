import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "@/components/auth-forms";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const [ws, user] = await Promise.all([getWorkspace(), getCurrentUser()]);
  if (!ws) redirect("/setup");
  if (user) redirect(user.mustChangePassword ? "/account" : homeFor(user.role));

  return (
    <AuthShell
      title="Sign in"
      intro={`Use the email and password for your ${ws.name} account.`}
      footer="Forgot your password? Ask a workspace admin to reset it."
    >
      <LoginForm />
    </AuthShell>
  );
}
