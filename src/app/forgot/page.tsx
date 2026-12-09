import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { ForgotForm } from "@/components/auth-forms";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPage() {
  if (!(await getWorkspace())) redirect("/setup");
  return (
    <AuthShell
      title="Reset your password"
      intro="Enter the email you sign in with. If it has an account, we email a link to choose a new password."
      footer={
        <Link href="/login" className="link">
          Back to sign in
        </Link>
      }
    >
      <ForgotForm />
    </AuthShell>
  );
}
