import { ArrowDown, ArrowUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { deleteStageAction, moveStageAction, setCustomFieldArchivedAction } from "@/actions/sales";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { CustomFieldForm, LeadFormSwitch, StageForm } from "@/components/sales-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_ENTITY_LABEL, CUSTOM_FIELD_TYPE_LABEL } from "@/lib/sales";
import { listCustomFields, listStagesWithCounts } from "@/lib/sales-data";
import { getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Sales settings" };

export default async function SalesSettingsPage() {
  const user = await requireCan("settings");
  const [stages, fields, ws] = await Promise.all([
    listStagesWithCounts(user),
    listCustomFields(user, { includeArchived: true }),
    getWorkspace(),
  ]);

  return (
    <div className="max-w-4xl">
      {can(user, "settings", "edit") ? null : <ViewOnlyNote what="these settings" />}
      <Editable when={can(user, "settings", "edit")}>
      <PageHeader title="Sales settings" description="The pipeline's stages, the public enquiry form and the extra fields your team fills in." />

      <section className="mb-12" aria-labelledby="settings-stages">
        <h2 id="settings-stages" className="section-title">
          Pipeline stages
        </h2>
        <p className="hint mb-3">
          Deals move through these from left to right on the board. The chance of winning sets how much of a deal&apos;s value
          counts towards the weighted forecast. Won and lost are outcomes, not stages.
        </p>
        <ol className="mb-5 divide-y divide-line border-y border-line">
          {stages.map((stage, i) => (
            <li key={stage.id} className="flex flex-wrap items-end gap-3 py-3">
              <div className="min-w-0 flex-1">
                <StageForm stage={{ id: stage.id, name: stage.name, probability: stage.probability, color: stage.color }} />
              </div>
              <div className="flex items-center gap-1 pb-0.5">
                <span className="tabular mr-2 text-muted">
                  {stage.dealCount} {stage.dealCount === 1 ? "deal" : "deals"}
                </span>
                {i > 0 ? (
                  <ActionButton action={moveStageAction.bind(null, stage.id, -1)} className="btn btn-ghost btn-sm px-2">
                    <ArrowUp size={15} aria-hidden />
                    <span className="sr-only">Move {stage.name} earlier</span>
                  </ActionButton>
                ) : null}
                {i < stages.length - 1 ? (
                  <ActionButton action={moveStageAction.bind(null, stage.id, 1)} className="btn btn-ghost btn-sm px-2">
                    <ArrowDown size={15} aria-hidden />
                    <span className="sr-only">Move {stage.name} later</span>
                  </ActionButton>
                ) : null}
                {stages.length > 1 ? (
                  <ConfirmButton
                    action={deleteStageAction.bind(null, stage.id)}
                    label="Delete"
                    confirmLabel="Confirm delete"
                    className="btn btn-ghost btn-sm text-danger"
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ol>
        <div className="rounded-xl border border-line-strong p-4">
          <h3 className="mb-3 font-bold text-ink">Add a stage</h3>
          <StageForm />
        </div>
      </section>

      <section className="mb-12" aria-labelledby="settings-form">
        <h2 id="settings-form" className="section-title">
          Public enquiry form
        </h2>
        <p className="hint mb-3 max-w-[70ch]">
          A page anyone can open, with no sign-in, that asks for a name, email, phone, company and message. Each
          submission becomes a new lead and everyone whose role covers leads is notified. It is limited to a few
          submissions per sender, so it cannot be used to flood the inbox.
        </p>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line-strong p-4">
          <LeadFormSwitch enabled={ws?.leadFormEnabled ?? false} />
          {ws?.leadFormEnabled ? (
            <p className="text-body">
              The form is on at{" "}
              <Link href="/enquiry" className="link" target="_blank">
                /enquiry
              </Link>
              . Link to that address from your website&apos;s contact page or buttons.
            </p>
          ) : (
            <p className="text-body">The form is off. Its address shows a not-found page until you turn it on.</p>
          )}
        </div>
      </section>

      <section aria-labelledby="settings-fields">
        <h2 id="settings-fields" className="section-title">
          Custom fields
        </h2>
        <p className="hint mb-3 max-w-[70ch]">
          Extra details to record on deals, contacts and leads, such as the service asked for or a budget range. They appear in
          the forms and in CSV exports.
        </p>
        {CUSTOM_FIELD_ENTITIES.map((entity) => {
          const rows = fields.filter((f) => f.entity === entity);
          if (rows.length === 0) return null;
          return (
            <div key={entity} className="mb-6">
              <h3 className="font-bold text-ink">{CUSTOM_FIELD_ENTITY_LABEL[entity]}</h3>
              <ul className="divide-y divide-line border-y border-line">
                {rows.map((field) => (
                  <li key={field.id} className="flex flex-wrap items-end gap-3 py-3">
                    {field.archivedAt ? (
                      <p className="min-w-0 flex-1 text-muted">
                        {field.label} <span className="chip ml-1">Archived</span>
                      </p>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <CustomFieldForm field={{ id: field.id, label: field.label, type: field.type, options: field.options }} />
                      </div>
                    )}
                    <div className="flex items-center gap-2 pb-0.5">
                      <span className="text-muted">{CUSTOM_FIELD_TYPE_LABEL[field.type]}</span>
                      {field.archivedAt ? (
                        <ActionButton action={setCustomFieldArchivedAction.bind(null, field.id, false)}>Restore</ActionButton>
                      ) : (
                        <ConfirmButton
                          action={setCustomFieldArchivedAction.bind(null, field.id, true)}
                          label="Archive"
                          confirmLabel="Confirm archive"
                          className="btn btn-ghost btn-sm text-danger"
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <div className="rounded-xl border border-line-strong p-4">
          <h3 className="mb-3 font-bold text-ink">Add a field</h3>
          <CustomFieldForm />
        </div>
      </section>
      </Editable>
    </div>
  );
}
