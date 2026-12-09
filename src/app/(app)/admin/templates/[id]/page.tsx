import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteTemplateAction, setTemplateArchivedAction } from "@/actions/templates";
import { ConfirmButton, ResultButton } from "@/components/forms";
import { TemplateEditor } from "@/components/template-editor";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { ENTITIES, PAYMENT_FIELDS, type EntityKey } from "@/lib/automation/catalog";
import { render, unknownFields } from "@/lib/automation/merge";
import { can } from "@/lib/permissions";
import { getTemplate } from "@/lib/template-data";
import { SAMPLE_NAMESPACES, TEMPLATE_KINDS, isTemplateKind, sampleBundle, type FORM_FIELD_TYPES } from "@/lib/templates";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Template" };

const MERGE_ENTITIES: EntityKey[] = ["client", "project", "task", "contact", "lead", "deal", "invoice"];

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const template = await getTemplate(id);
  if (!template || !isTemplateKind(template.kind)) notFound();
  const kind = template.kind;
  const [ws, { today }] = await Promise.all([getWorkspace(), getToday()]);
  const isText = kind === "email" || kind === "message" || kind === "document";

  const mergeFields = [
    ...MERGE_ENTITIES.map((entity) => ({
      group: ENTITIES[entity].label,
      fields: Object.entries(ENTITIES[entity].fields)
        .filter(([key]) => key !== "url")
        .map(([key, info]) => ({ value: `${entity}.${key}`, label: info.label })),
    })),
    { group: "Payment", fields: Object.entries(PAYMENT_FIELDS).map(([key, info]) => ({ value: `payment.${key}`, label: info.label })) },
    {
      group: "Other",
      fields: [
        { value: "today", label: "Today's date" },
        { value: "workspace.name", label: "Company name" },
      ],
    },
  ];
  const options = { today, currency: ws?.currency ?? "USD", workspaceName: ws?.name ?? "" };
  const sample = sampleBundle(today);
  const unknown = isText ? unknownFields(`${template.subject} ${template.body}`, SAMPLE_NAMESPACES) : [];

  return (
    <div className="max-w-4xl">
      <p className="mb-2">
        <Link href="/admin/templates" className="link">
          Back to templates
        </Link>
      </p>
      <PageHeader title={template.name} description={`${TEMPLATE_KINDS[kind].label} template. ${TEMPLATE_KINDS[kind].uses}`} />
      {canEdit ? null : <ViewOnlyNote what="this template" />}
      {template.archivedAt ? <p className="alert mb-6 bg-canvas text-body">This template is archived, so it is not offered anywhere.</p> : null}

      <Editable when={canEdit}>
        <TemplateEditor
          initial={{
            id: template.id,
            kind,
            name: template.name,
            description: template.description,
            subject: template.subject,
            body: template.body,
            lists: template.data.lists ?? [],
            items: (template.data.items ?? []).map((item) => ({ title: item.title, description: item.description ?? "", dueInDays: item.dueInDays ?? null, list: item.list ?? "" })),
            fields: (template.data.fields ?? []).map((field) => ({ label: field.label, type: field.type as keyof typeof FORM_FIELD_TYPES, required: field.required ?? false })),
          }}
          mergeFields={mergeFields}
        />
      </Editable>

      {isText && template.body.trim() ? (
        <section className="mt-12" aria-labelledby="tp-preview">
          <h2 id="tp-preview" className="section-title">
            Preview
          </h2>
          <p className="hint mb-3">How the saved text reads with made-up records in place of the merge fields.</p>
          {unknown.length > 0 ? (
            <p className="alert alert-error mb-3">
              {unknown.length === 1 ? "This merge field is" : "These merge fields are"} not known and will come out empty: {unknown.map((u) => `{{${u}}}`).join(", ")}.
            </p>
          ) : null}
          <div className="rounded-xl border border-line p-5" data-template-preview>
            {kind === "email" ? <p className="mb-3 border-b border-line pb-3 font-bold text-ink">{render(template.subject, sample, options)}</p> : null}
            {render(template.body, sample, options)
              .split(/\n\s*\n/)
              .map((paragraph, i) => (
                <p key={i} className="mb-3 whitespace-pre-line text-body last:mb-0">
                  {paragraph}
                </p>
              ))}
          </div>
        </section>
      ) : null}

      {canEdit ? (
        <section className="mt-12 border-t border-line pt-6" aria-labelledby="tp-remove">
          <h2 id="tp-remove" className="section-title mb-1">
            Archive or delete
          </h2>
          <p className="hint mb-3">Archiving stops the template being offered but keeps it. Deleting removes it for good. Either way, an automation step that uses it fails until the step is changed.</p>
          <div className="flex flex-wrap items-start gap-3">
            <ResultButton action={setTemplateArchivedAction.bind(null, template.id, template.archivedAt === null)}>{template.archivedAt ? "Restore" : "Archive"}</ResultButton>
            <ConfirmButton action={deleteTemplateAction.bind(null, template.id)} label="Delete this template" confirmLabel="Confirm delete" />
          </div>
        </section>
      ) : null}
    </div>
  );
}
