import type { Metadata } from "next";
import { setCustomFieldArchivedAction } from "@/actions/sales";
import { ActionButton } from "@/components/forms";
import { CustomFieldForm } from "@/components/sales-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { allFieldDefs } from "@/lib/custom-field-data";
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_ENTITY_LABEL, CUSTOM_FIELD_TYPE_LABEL, CUSTOM_MONEY_AREA, MAX_CUSTOM_FIELDS } from "@/lib/custom-fields";
import { AREA, can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Custom fields" };

const WHERE: Record<(typeof CUSTOM_FIELD_ENTITIES)[number], string> = {
  client: "On the client's page.",
  project: "In the project's settings.",
  task: "In the task panel, for every project.",
  deal: "On the deal form and the deal's page.",
  contact: "On the contact form.",
  lead: "On the lead form.",
  employee: "On the person's record, in the part only People managers see.",
};

export default async function CustomFieldsPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const fields = await allFieldDefs({ includeArchived: true });

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Custom fields"
        description="Extra fields for the things this agency tracks that the suite does not have a box for. Each kind of record has its own set. Automations can read them, set them and start when one changes, and the API returns them."
      />
      {canEdit ? null : <ViewOnlyNote what="custom fields" />}

      <Editable when={canEdit}>
        <section className="mb-12 rounded-xl border border-line p-5" aria-labelledby="cf-new">
          <h2 id="cf-new" className="section-title mb-3">
            New field
          </h2>
          <CustomFieldForm entities={CUSTOM_FIELD_ENTITIES} />
          <p className="hint mt-3">
            A money field is shown only to roles that see money in that part of the suite. A person field holds a team member. A file field points at one of the record&apos;s own attachments. Up to{" "}
            {MAX_CUSTOM_FIELDS} fields for each kind of record.
          </p>
        </section>

        {CUSTOM_FIELD_ENTITIES.map((entity) => {
          const own = fields.filter((f) => f.entity === entity);
          return (
            <section key={entity} className="mb-10" aria-labelledby={`cf-${entity}`} data-field-entity={entity}>
              <h2 id={`cf-${entity}`} className="section-title">
                {CUSTOM_FIELD_ENTITY_LABEL[entity]}
              </h2>
              <p className="hint mb-3">
                {WHERE[entity]} Money fields here follow &quot;see money&quot; on {AREA[CUSTOM_MONEY_AREA[entity]].label}.
              </p>
              {own.length === 0 ? (
                <p className="text-muted">No custom fields.</p>
              ) : (
                <ul className="divide-y divide-line border-y border-line">
                  {own.map((field) => (
                    <li key={field.id} className={`flex flex-wrap items-start gap-3 py-3 ${field.archivedAt ? "opacity-60" : ""}`} data-field={field.label}>
                      <div className="min-w-0 flex-1">
                        {field.archivedAt ? (
                          <span className="font-semibold text-ink">{field.label}</span>
                        ) : (
                          <CustomFieldForm field={{ id: field.id, label: field.label, type: field.type, options: field.options }} />
                        )}
                      </div>
                      <span className="pt-1.5 text-muted">
                        {CUSTOM_FIELD_TYPE_LABEL[field.type]}
                        {field.archivedAt ? ", archived" : ""}
                      </span>
                      {field.archivedAt ? (
                        <ActionButton action={setCustomFieldArchivedAction.bind(null, field.id, false)}>Restore</ActionButton>
                      ) : (
                        <ActionButton action={setCustomFieldArchivedAction.bind(null, field.id, true)} className="btn btn-ghost btn-sm">
                          Archive
                        </ActionButton>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </Editable>
    </div>
  );
}
