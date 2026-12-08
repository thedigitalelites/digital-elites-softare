import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WorkspaceForm } from "@/components/admin-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireCan("settings");
  const ws = await getWorkspace();
  if (!ws) notFound();

  return (
    <div className="max-w-2xl">
      {can(user, "settings", "edit") ? null : <ViewOnlyNote what="these settings" />}
      <Editable when={can(user, "settings", "edit")}>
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
      </Editable>
    </div>
  );
}
