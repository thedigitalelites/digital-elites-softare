import type { Metadata } from "next";
import Link from "next/link";
import { AutomationBuilder } from "@/components/automation-builder";
import { PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { builderOptions } from "@/lib/automation-data";

export const metadata: Metadata = { title: "New automation" };

export default async function NewAutomationPage() {
  await requireCan("settings", "edit");
  const options = await builderOptions();
  return (
    <div className="max-w-5xl">
      <p className="mb-2">
        <Link href="/admin/automations" className="link">
          Back to automations
        </Link>
      </p>
      <PageHeader title="New automation" description="Choose what starts it, add conditions if it should only run sometimes, then add the steps. No code is involved." />
      <AutomationBuilder
        initial={{
          id: null,
          name: "",
          description: "",
          module: "projects",
          trigger: { kind: "date_reached", entity: "task", field: "due_date", offsetDays: 1, at: "09:00" },
          conditions: { match: "all", rules: [] },
          steps: [],
        }}
        options={options}
        sourceNames={Object.fromEntries(options.sources.map((s) => [s.id, s.name]))}
      />
    </div>
  );
}
