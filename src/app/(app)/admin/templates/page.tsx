import type { Metadata } from "next";
import Link from "next/link";
import { NewTemplateForm } from "@/components/template-editor";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { listTemplates } from "@/lib/template-data";
import { TEMPLATE_KINDS, TEMPLATE_KIND_KEYS } from "@/lib/templates";

export const metadata: Metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const all = await listTemplates({ includeArchived: true });
  const now = new Date();

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Templates"
        description="Reusable starting points, so routine work starts the same way every time. Text templates can hold merge fields such as {{client.name}}, which are filled in when the template is used."
      />
      {canEdit ? null : <ViewOnlyNote what="templates" />}

      <Editable when={canEdit}>
        <section className="mb-12 rounded-xl border border-line p-5" aria-labelledby="tp-new">
          <h2 id="tp-new" className="section-title mb-3">
            New template
          </h2>
          <NewTemplateForm />
        </section>
      </Editable>

      {TEMPLATE_KIND_KEYS.map((kind) => {
        const rows = all.filter((t) => t.kind === kind);
        return (
          <section key={kind} className="mb-10" aria-labelledby={`tp-${kind}`} data-template-kind={kind}>
            <h2 id={`tp-${kind}`} className="section-title">
              {TEMPLATE_KINDS[kind].plural}
            </h2>
            <p className="hint mb-3 max-w-3xl">{TEMPLATE_KINDS[kind].uses}</p>
            {rows.length === 0 ? (
              <p className="text-muted">None yet.</p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {rows.map((template) => (
                  <li key={template.id} className={`flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5 ${template.archivedAt ? "opacity-60" : ""}`}>
                    <Link href={`/admin/templates/${template.id}`} className="font-bold text-ink hover:underline">
                      {template.name}
                    </Link>
                    <span className="min-w-0 flex-1 text-body">{template.description}</span>
                    <span className="text-[0.9rem] text-muted">
                      {template.archivedAt ? "Archived" : `Changed ${relativeTime(template.updatedAt, now)}`}
                      {kind === "project" || kind === "task_list" || kind === "checklist" ? `, ${template.data.items?.length ?? 0} rows` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
