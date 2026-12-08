import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceForm } from "@/components/admin-forms";
import { PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireAdmin();
  const ws = await getWorkspace();
  if (!ws) notFound();

  return (
    <div className="max-w-2xl">
      <PageHeader title="Settings" description="Name, branding and regional settings for the whole workspace." />
      <WorkspaceForm
        workspace={{
          name: ws.name,
          brandColor: ws.brandColor,
          logoUrl: ws.logoUrl,
          currency: ws.currency,
          timezone: ws.timezone,
          weekStartsOn: ws.weekStartsOn,
        }}
      />
    </div>
  );
}
