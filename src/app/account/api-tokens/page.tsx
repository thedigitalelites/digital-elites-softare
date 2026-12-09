import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TokenForm } from "@/components/api-forms";
import { AuthShell } from "@/components/auth-shell";
import { TokenTable } from "@/components/token-table";
import { listMyTokens } from "@/lib/api-data";
import { requireUser } from "@/lib/auth";
import { workspaceInfo } from "@/lib/automation/records";

export const metadata: Metadata = { title: "Your API tokens" };

export default async function MyTokensPage() {
  const user = await requireUser();
  // The API is for the team. Client users have the portal.
  if (user.role === "client") notFound();
  const [tokens, ws] = await Promise.all([listMyTokens(user.id), workspaceInfo()]);

  return (
    <AuthShell
      wide
      title="Your API tokens"
      intro={`A token lets a script or tool act as you through the API at ${ws.appUrl}/api/v1. It can do only what your role, ${user.roleName}, allows, and only the parts you tick.`}
      footer={
        <Link href="/account" className="link">
          Back to your account
        </Link>
      }
    >
      <section className="mb-8" aria-labelledby="mt-list">
        <h2 id="mt-list" className="section-title mb-3">
          Tokens
        </h2>
        {tokens.length > 0 ? <TokenTable rows={tokens} canRevoke label="Your API tokens" /> : <p className="text-muted">You have no tokens yet.</p>}
      </section>
      <section aria-labelledby="mt-new">
        <h2 id="mt-new" className="section-title mb-3">
          New token
        </h2>
        <TokenForm kind="personal" />
      </section>
    </AuthShell>
  );
}
