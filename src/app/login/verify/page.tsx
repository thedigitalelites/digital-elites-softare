import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { VerifyForm } from "@/components/auth-forms";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { findToken } from "@/lib/tokens";

export const metadata: Metadata = { title: "Two-factor sign-in" };

export default async function VerifyPage() {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));
  // The page exists only between a correct password and the code.
  const pending = await findToken((await cookies()).get("tde_mfa")?.value ?? "", "mfa");
  if (!pending) redirect("/login");

  return (
    <AuthShell
      title="Enter your code"
      intro="Your password is correct. One more step keeps the account safe if the password is ever stolen."
      footer={
        <Link href="/login" className="link">
          Start again
        </Link>
      }
    >
      <VerifyForm />
    </AuthShell>
  );
}
