import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { SetupForm } from "@/components/auth-forms";
import { db } from "@/db/client";
import { users } from "@/db/schema";

export const metadata: Metadata = { title: "Set up" };

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "The Digital Elites";

export default async function SetupPage() {
  // Setup is available only until the first account exists.
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  if (n > 0) redirect("/login");

  return (
    <AuthShell
      title="Set up your workspace"
      intro="This runs once. It creates the workspace and your owner account; you add the rest of the team afterwards."
    >
      <SetupForm defaultCompany={appName} />
    </AuthShell>
  );
}
